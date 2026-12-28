"""Local demonstration adapter for the pinned TaskFlow checkout."""
import os
from datetime import datetime, timezone

from flask import request, session
from werkzeug.security import generate_password_hash


def create_app(config):
    # TaskFlow creates a module-level app on import. Set the isolated path first.
    os.environ["DB_PATH"] = config["DATABASE"]
    os.environ["SECRET_KEY"] = config["SECRET_KEY"]
    os.environ.pop("OPENAI_API_KEY", None)
    os.environ.pop("ANTHROPIC_API_KEY", None)
    import app as project
    import sqlite3

    app = project.create_app({
        "DB_PATH": config["DATABASE"],
        "SECRET_KEY": config["SECRET_KEY"],
        "SESSION_COOKIE_SECURE": False,
        "TRUST_PROXY": False,
    })
    conn = sqlite3.connect(config["DATABASE"])
    try:
        conn.execute(
            "INSERT INTO tf_users(email,name,password_hash,created_at) VALUES(?,?,?,?)",
            ("demo@example.invalid", "Demo", generate_password_hash(os.urandom(24).hex()),
             datetime.now(timezone.utc).isoformat()),
        )
        conn.commit()
    finally:
        conn.close()

    @app.before_request
    def demo_session():
        # Only this disposable instance has an automatic synthetic session.
        if request.path.startswith("/api/") and not session.get("uid"):
            session["uid"] = 1
            session["csrf"] = "taskflow-local-demo"

    return app
