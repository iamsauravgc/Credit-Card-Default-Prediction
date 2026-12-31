"""Entry point for Vercel. Docker and local runs start scripts/api.py directly."""
import os
import sys

sys.path.insert(0, os.path.join(os.path.dirname(os.path.abspath(__file__)), "scripts"))

from api import app  # noqa: E402,F401
