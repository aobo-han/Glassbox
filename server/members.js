import { DatabaseSync } from 'node:sqlite';
import { scryptSync, timingSafeEqual, randomBytes } from 'node:crypto';

const db = new DatabaseSync(':memory:');
db.exec('CREATE TABLE members (id INTEGER PRIMARY KEY, account TEXT UNIQUE, name TEXT, salt BLOB, digest BLOB)');

export function addMember(id, account, name, passcode) {
  const salt = randomBytes(16);
  const digest = scryptSync(passcode, salt, 32);
  db.prepare('INSERT INTO members VALUES (?, ?, ?, ?, ?)').run(id, account, name, salt, digest);
}

export function findMember(account, trace) {
  // 问 SQLite：这个账号属于谁？找不到就返回空。
  const query = db.prepare('SELECT * FROM members WHERE account = ?');
  const row = query.get(account);
  return row;
}

export function matches(passcode, member) {
  // 用同样的办法处理输入，再核对结果；数据库不存口令原文。
  const digest = scryptSync(passcode, member.salt, 32);
  return timingSafeEqual(digest, member.digest);
}

export function profile(id) {
  return db.prepare('SELECT id, name FROM members WHERE id = ?').get(id);
}
