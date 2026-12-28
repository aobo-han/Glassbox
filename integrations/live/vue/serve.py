import os
import sys
from pathlib import Path
from werkzeug.serving import make_server
from adapter import create_app

base = Path(__file__).resolve().parents[3] / '.workbench/live-vue'
sys.path.insert(0, str(base / 'repo'))
db = Path(sys.argv[1]).resolve()
if not str(db).startswith(str(base.resolve()) + os.sep):
    raise ValueError('Database must be inside the isolated workbench')
if db.exists():
    raise ValueError('Use a new database path')
app = create_app({'SQLALCHEMY_DATABASE_URI': 'sqlite:///' + db.as_posix(),
                  'SECRET_KEY': 'local-demo-only', 'TESTING': True, 'SEED_DEMO': False})
server = make_server('127.0.0.1', 0, app, threaded=True)
print('PORT=' + str(server.server_port), flush=True)
server.serve_forever()
