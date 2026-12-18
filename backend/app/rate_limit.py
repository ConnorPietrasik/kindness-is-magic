"""Rate limiter configuration — shared to avoid circular imports."""

import os

from slowapi import Limiter
from slowapi.util import get_remote_address


def _rate_limit_key(request):
    """Return the rate-limit key (client IP), or None to skip rate-limiting.

    Behind a reverse proxy the real client IP is the LAST entry of
    X-Forwarded-For (each proxy appends; clients can only prepend). None skips
    limiting in tests ('testclient') and when DEBUG is set (internal container
    IPs in the dev stack). Reads os.environ at call time so test monkeypatching
    works.
    """
    xff = request.headers.get("x-forwarded-for", "")
    addr = xff.split(",")[-1].strip() or get_remote_address(request)
    if addr == "testclient":
        return None
    # Skip rate-limiting in non-production (dev + e2e test) environments
    if os.environ.get("DEBUG", "false").lower() == "true":
        return None
    return addr


limiter = Limiter(key_func=_rate_limit_key)
