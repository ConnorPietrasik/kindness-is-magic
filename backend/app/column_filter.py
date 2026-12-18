"""Column filtering: the ``columns`` query param for admin list endpoints.

Parses the comma-separated ``columns`` param, lets endpoints check which
fields a response needs (to skip dependent DB lookups), and trims items to
the requested fields (always including required and always-include fields).
"""

import math
from dataclasses import dataclass

from fastapi import HTTPException, status


@dataclass
class ColumnRequest:
    """Parsed column filter from the ``columns`` query parameter.

    Use ``request.needs("field_name")`` to check whether a column
    (and its dependent DB lookups) are required for the response.
    When the client sends no ``columns`` param, all fields are needed.
    """

    _requested: set[str] | None = None

    @classmethod
    def parse(cls, columns: str | None) -> "ColumnRequest":
        if columns is None:
            return cls(None)
        return cls({c.strip() for c in columns.split(",") if c.strip()})

    def needs(self, *field_names: str) -> bool:
        """Return True if any of the given field names are needed."""
        if self._requested is None:
            return True
        return any(name in self._requested for name in field_names)


def _get_required_fields(model_cls) -> set[str]:
    """Extract required field names from a Pydantic model class."""
    required: set[str] = set()
    for name, field_info in model_cls.model_fields.items():
        if field_info.is_required():
            required.add(name)
    return required


def apply_column_filter(
    items: list,
    columns: str | None,
    *,
    model: type | None = None,
    always_include: set[str] | None = None,
) -> list[dict]:
    """Filter model instances (or dicts) to only the requested columns.

    *columns* None → full model_dump. Otherwise model_dump(include=...) with
    *always_include* fields forced in, and Pydantic-required fields always
    included so partial dicts stay valid against the response schema. Raises 422
    on a column name that isn't a field of the response model (whitelist).
    """
    if columns is None:
        if items and isinstance(items[0], dict):
            return list(items)
        return [item.model_dump() for item in items]

    requested = set(c.strip() for c in columns.split(",") if c.strip())
    if always_include:
        requested.update(always_include)

    model_cls: type | None = model
    if model_cls is None and items and hasattr(type(items[0]), "model_fields"):
        model_cls = type(items[0])

    if model_cls is not None:
        # Always include required fields so partial dicts satisfy the response schema
        requested.update(_get_required_fields(model_cls))
        # Validate against whitelist — reject unknown column names
        allowed = set(model_cls.model_fields.keys())
        unknown = requested - allowed
        if unknown:
            raise HTTPException(
                status_code=status.HTTP_422_UNPROCESSABLE_CONTENT,
                detail=f"Unknown column(s): {', '.join(sorted(unknown))}",
            )

    if items and isinstance(items[0], dict):
        return [{k: v for k, v in item.items() if k in requested} for item in items]
    return [item.model_dump(include=requested) for item in items]


def column_filtered_page(
    items: list,
    columns: str | None,
    *,
    model: type | None = None,
    key: str,
    total: int,
    page: int,
    page_size: int,
    always_include: set[str] | None = None,
) -> dict:
    """Build the paginated, column-filtered list envelope.

    Returns ``{"<key>": items, "total", "page", "page_size", "total_pages"}`` where the
    items are filtered through :func:`apply_column_filter`.

    Pass *model* (the item response model class) so column-name validation
    runs even when the page is empty.

    NOTE: Returns a plain dict (not the ``*ListResponse`` model) because
    apply_column_filter produces partial dicts with only requested columns.
    FastAPI validates this dict against the annotated response model —
    required fields are always included so validation passes.
    """
    return {
        key: apply_column_filter(items, columns, model=model, always_include=always_include),
        "total": total,
        "page": page,
        "page_size": page_size,
        "total_pages": math.ceil(total / page_size) if total else 0,
    }
