def create_app(config):
    from flask_sqlalchemy import SQLAlchemy
    from pathlib import Path
    original_init = SQLAlchemy.init_app

    def isolated_init(extension, application):
        application.config.update(config)
        return original_init(extension, application)

    SQLAlchemy.init_app = isolated_init
    try:
        from app import app, db, bcrypt
    finally:
        SQLAlchemy.init_app = original_init
    from models.role import Role
    from models.admin import Admin
    from models.instructor import Instructor
    from models.student import Student
    from models.unit import Unit

    with app.app_context():
        from sqlalchemy.engine import make_url
        expected = make_url(config['SQLALCHEMY_DATABASE_URI']).database
        actual = db.engine.url.database
        if not expected or Path(actual).resolve() != Path(expected).resolve():
            raise RuntimeError('Refusing to initialize a database outside the worker allocation')
        db.create_all()
        if not Role.query.first():
            db.session.add_all([Role('Admin'), Role('Instructor'), Role('Student')])
            db.session.flush()
            password = bcrypt.generate_password_hash('123456').decode('utf-8')
            db.session.add(Admin(id=1, name='Demo Admin', email_address='admin@test.com', password_hash=password, role_id=1))
            db.session.add(Instructor(id=1, name='Demo Instructor', staff_number='SN-1001', email_address='instructor@test.com', password_hash=password, role_id=2))
            db.session.add(Unit(id=1, unit_code='CS-1001', name='Data Structures'))
            db.session.add(Student(id=1, student_number='ECE211-3001/2023', name='Demo Student', email_address='student@test.com', password_hash=password, grade=80, attendance=90, role_id=3, unit_id=1, instructor_id=1))
            db.session.commit()
    return app
