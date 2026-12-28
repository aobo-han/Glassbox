// Build only. From lab/: node build-probe.mjs [path-to-acorn-8.15.0]
// The adapter targets reviewed, synchronous, single-file games using the DOM
// features in probe.js. Never compile arbitrary user uploads or model text.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { resolve } from 'node:path';
const { parse } = createRequire(import.meta.url)(process.argv[2] ? resolve(process.argv[2]) : 'acorn');
const input = readFileSync(new URL('./upstream/game.js', import.meta.url), 'utf8');
const tree = parse(input, {ecmaVersion:2022, locations:true});
const text = n => input.slice(n.start, n.end);
const row = n => n.loc.start.line;
const sites = [], counts = new Map();
function site(n,kind,label,base,settings) {
  const key = kind + row(n);
  counts.set(key,(counts.get(key) || 0) + 1);
  const id = key + '_' + counts.get(key);
  sites.push({id,line:row(n),label,base,...settings});
  return JSON.stringify(id);
}
function children(n) {
  return Object.values(n).flat().filter(v => v && typeof v.type === 'string')
    .sort((a,b)=>a.start-b.start);
}
function propertyPath(n, child, prefix) {
  if (n.type === 'VariableDeclarator') return n.id.name;
  if (n.type === 'ArrayExpression') return prefix + '[' + n.elements.indexOf(child) + ']';
  if (n.type === 'Property') return prefix + '.' + text(n.key);
  if (n.type === 'AssignmentExpression') return text(n.left);
  return prefix;
}
function numberSettings(value, owner) {
  if (owner.operator === '*=') return {min:-1,max:1,step:0.1};
  const magnitude = Math.abs(value);
  if (magnitude && magnitude < 1) return {min:-4,max:4,step:0.05};
  const max = Math.max(20, 4 * magnitude);
  return {min:-max,max,step:magnitude > 10 ? 1 : 0.5};
}
function transform(n, parent, path='') {
  const line = row(n);
  const label = path || text(parent || n).replace(/\s+/g,' ').slice(0,85);
  // The renderer replays draws on a fixed-size, cleared surface.
  if (n.type === 'CallExpression' && text(n.callee) === 'ctx.clearRect' ||
      n.type === 'AssignmentExpression' && /^canvas\.(width|height)$/.test(text(n.left))) return text(n);
  if (n.type === 'Literal' && typeof n.value === 'number' ||
      n.type === 'UnaryExpression' && n.operator === '-' && typeof n.argument.value === 'number') {
    const val = Number(text(n));
    const id = site(n,'n',label,val,numberSettings(val,parent));
    return '__gb.take(' + id + ',' + line + ')';
  }
  if (n.type === 'Literal' && typeof n.value === 'string' && /\.(fillStyle|color)$/.test(path)) {
    const options = [...new Set([n.value,'black','red','blue','purple','teal','orange','white'])];
    return '__gb.take(' + site(n,'k',label,n.value,{options}) + ',' + line + ')';
  }
  if (n.type === 'BinaryExpression' && ['<','>','<=','>='].includes(n.operator)) {
    const id = site(n,'c',text(n),n.operator,{options:['<','<=','>','>=','===','!==']});
    return '__gb.compare(' + id + ',' + line + ',' + transform(n.left,n) + ',' + transform(n.right,n) + ')';
  }
  // Preserve lexical context and the original JS evaluation order, including
  // short circuiting. All operator changes go through a closed enum at runtime.
  let cursor = n.start, out = '';
  for (const ch of children(n)) {
    if (ch.start < cursor) continue;
    out += input.slice(cursor,ch.start);
    let code = transform(ch,n,propertyPath(n,ch,path));
    if (n.type === 'IfStatement' && ch === n.test) {
      const id = site(n,'b',text(ch).replace(/\s+/g,' ').slice(0,95),'auto',{options:['auto','true','false']});
      code = '(__gb.mark(' + line + '),__gb.branch(' + id + ',' + line + ',(' + code + ')))';
    }
    out += code;
    cursor = ch.end;
  }
  out += input.slice(cursor,n.end);
  if (n.type === 'AssignmentExpression') {
    const target = text(n.left);
    if (/^([a-zA-Z_$][\w$]*\.)/.test(target) && !/^(canvas|document|ctx)\./.test(target)) {
      const id = site(n,'s',text(n),'run',{options:['run','skip']});
      // Only data properties of this reviewed project. Capture old and new
      // values around the assignment itself, not two distant frame snapshots.
      if(n.left.computed || n.left.object.type!=='Identifier') throw new Error('Unsupported write target: '+target);
      const args = id+','+line;
      return '(__gb.enabled('+args+')?__gb.wrote('+args+','+text(n.left.object)+','+
        JSON.stringify(n.left.property.name)+','+target+',('+out+')):void 0)';
    }
    // A listener registration and a listener call can occur on the same line.
    if (parent.type === 'ArrowFunctionExpression') {
      return '(__gb.input(' + line + ',e.type,e.code),' + out + ')';
    }
  }
  if (n.type === 'CallExpression' && /^ctx\.fill(Rect|Text)$/.test(text(n.callee))) {
    const id = site(n,'d',text(n),'run',{options:['run','skip']});
    return '(__gb.draw(' + id + ',' + line + ')?(' + out + '):void 0)';
  }
  if (n.type === 'ExpressionStatement' && !/^\(__gb\.(draw|enabled)\(/.test(out))
    return '(__gb.mark(' + line + '),' + out.replace(/;$/, '') + ');';
  if (n.type === 'ForOfStatement' || n.type === 'VariableDeclaration' && parent.type === 'Program') {
    return '__gb.mark(' + line + ');' + out;
  }
  return out;
}
const last = tree.body.at(-1);
if (last.type !== 'ExpressionStatement' || last.expression.type !== 'CallExpression') {
  throw new Error('Expected the last statement to start a frame loop.');
}
const roots = tree.body.filter(n=>n.type === 'VariableDeclaration').flatMap(n=>n.declarations)
  .filter(n=>['ArrayExpression','ObjectExpression'].includes(n.init?.type)).map(n=>n.id.name);
const instrumented = tree.body.slice(0,-1).map(n=>transform(n,tree)).join('\n');
const start = transform(last,tree);
sites.sort((a,b)=>a.line-b.line);
const generated = [
  '// Generated by lab/build-probe.mjs from upstream/game.js. Do not hand edit.',
  'export const source = ' + JSON.stringify(input) + ';',
  'export const sites = ' + JSON.stringify(sites,null,1) + ';',
  'export function bind(__gb, document, requestAnimationFrame) {',
  instrumented,
  'return {start(){' + start + '}, roots:{' + roots.join(',') + '}};',
  '}', ''
].join('\n');
writeFileSync(new URL('./probe-game.js',import.meta.url), generated);
console.log('Generated',sites.length,'editable sites and',roots.length,'state roots.');
