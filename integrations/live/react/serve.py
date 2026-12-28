"""Serve the uninstrumented build with a newly allocated demo database."""
import sys
import tempfile
import threading
from pathlib import Path
from flask import send_from_directory
from werkzeug.serving import make_server
from school_factory import create_app

work = Path(__file__).resolve().parents[3] / '.workbench/live-react'
sys.path.insert(0, str(work / 'repo/server'))
with tempfile.TemporaryDirectory(prefix='baseline-', dir=work, ignore_cleanup_errors=True) as temporary:
    db = Path(temporary) / 'demo.db'
    app = create_app({'SQLALCHEMY_DATABASE_URI': 'sqlite:///' + db.as_posix(),
                      'SECRET_KEY': 'local-demo-only', 'TESTING': True})

    @app.get('/baseline/<path:name>')
    def asset(name):
        if name == 'index.html':
            return '<div id="root"></div><link rel="stylesheet" href="/baseline/baseline.css"><script src="/baseline/baseline.js"></script>'
        if name not in ('baseline.js', 'baseline.css'):
            return '', 404
        return send_from_directory(work, name)

    server = make_server('127.0.0.1', 0, app, threaded=True)
    def stop():
        sys.stdin.readline()
        server.shutdown()
    threading.Thread(target=stop, daemon=True).start()
    print('PORT=' + str(server.server_port), flush=True)
    try:
        server.serve_forever()
    finally:
        server.server_close()
        with app.app_context():
            from models.dbconfig import db as extension
            extension.session.remove()
            extension.engine.dispose()
