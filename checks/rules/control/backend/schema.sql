-- Synthetic acceptance control, not an upstream project.
CREATE TABLE quantities (
  id SERIAL PRIMARY KEY,
  quantity INTEGER NOT NULL
);
CREATE TABLE durations (
  id SERIAL PRIMARY KEY,
  duration INTEGER NOT NULL
);
