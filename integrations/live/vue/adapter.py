import os


def create_app(config):
    os.environ['BOOKVISER_DEMO_PASSWORD'] = 'librarian_password'
    import flask_sqlalchemy

    original = flask_sqlalchemy.SQLAlchemy

    class IsolatedSQLAlchemy(original):
        def init_app(self, app):
            app.config['SQLALCHEMY_DATABASE_URI'] = config['SQLALCHEMY_DATABASE_URI']
            app.config['JWT_VERIFY_SUB'] = False
            app.config['JWT_SECRET_KEY'] = config['SECRET_KEY']
            return super().init_app(app)

    flask_sqlalchemy.SQLAlchemy = IsolatedSQLAlchemy
    try:
        import backend
    finally:
        flask_sqlalchemy.SQLAlchemy = original
    app = backend.app
    app.config.update(TESTING=config.get('TESTING', False))
    with app.app_context():
        backend.create_tables()
    if config.get('SEED_DEMO', True):
        from backend.models import User
        with app.app_context():
            exists = User.query.filter_by(username='reader').first()
        if not exists:
            response = app.test_client().post('/api/register', json={
                'username': 'reader', 'email': 'reader@example.test',
                'password': 'demo-reader', 'role': 'user'})
            if response.status_code != 201:
                raise RuntimeError('Demo reader registration failed')
    return app
