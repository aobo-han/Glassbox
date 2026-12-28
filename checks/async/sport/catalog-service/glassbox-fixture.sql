INSERT INTO categories (id, name, slug, type, is_active, created_at, updated_at)
VALUES (1, 'Running', 'running', 'standard', 1, NOW(), NOW());
INSERT INTO products (id, name, slug, category_id, price, stock, sold, is_active, created_at, updated_at)
VALUES (1, 'Trail Runner', 'trail-runner', 1, 100000, 20, 0, 1, NOW(), NOW());
