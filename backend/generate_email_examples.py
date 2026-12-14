#!/usr/bin/env python3
"""Write the email template examples to a folder of HTML files (no sending).

The admin **Templates** tab on the Emails page is the primary way to see these
(``GET /api/admin/emails/templates``); this is the offline equivalent — same
registry, same rendering — for browsing the HTML in a browser or diffing a
template change.

Usage:
    python3 generate_email_examples.py [--output-dir /path/to/dir]
"""

import argparse
import os
import sys
from pathlib import Path

# Ensure we can import from app/
sys.path.insert(0, os.path.dirname(os.path.abspath(__file__)))

from app.email_examples import EMAIL_TEMPLATES


def main() -> None:
    parser = argparse.ArgumentParser(description="Write the email template examples to HTML files")
    parser.add_argument(
        "--output-dir",
        default=os.path.join(os.path.dirname(os.path.abspath(__file__)), "email_examples"),
        help="Output directory for HTML files (default: email_examples/)",
    )
    args = parser.parse_args()
    output_dir = Path(args.output_dir)
    output_dir.mkdir(parents=True, exist_ok=True)

    print(f"Writing email examples into: {output_dir}\n")

    for example in EMAIL_TEMPLATES:
        filepath = output_dir / f"{example.key}.html"
        filepath.write_text(example.html, encoding="utf-8")
        print(f"  ✓ {filepath.name}  —  {example.label}")

    print("\nDone. Open the files in a browser to preview.")
    print(f"  Example: open {output_dir / (EMAIL_TEMPLATES[0].key + '.html')}")


if __name__ == "__main__":
    main()
