-- Local availability fixture. No working login, patient, appointment or outcome.
INSERT INTO users (email,password,role) VALUES ('fixture@example.invalid','no-login','DOCTOR');
INSERT INTO departments (name) VALUES ('Fixture department');
INSERT INTO doctors (user_id,department_id,first_name,last_name,specialization)
VALUES (1,1,'Local','Fixture','Example');
