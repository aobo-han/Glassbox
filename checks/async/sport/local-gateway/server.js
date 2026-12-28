// Local adapter for the upstream nginx routes. Business services remain unchanged.
const express = require('express');
const http = require('http');
const app = express();
const routes = [
  ['/api/admin/users', 'IDENTITY_URL'], ['/api/admin/stats', 'IDENTITY_URL'],
  ['/api/admin/orders', 'ORDER_URL'], ['/api/auth', 'IDENTITY_URL'], ['/api/users', 'IDENTITY_URL'],
  ...['products','brands','categories','reviews','wishlist','news'].map(x => ['/api/'+x, 'CATALOG_URL']),
  ...['orders','promotions','cart'].map(x => ['/api/'+x, 'ORDER_URL']), ['/api/payment', 'PAYMENT_URL']
];
app.use((req, res) => {
  const route = routes.find(([prefix]) => req.path === prefix || req.path.startsWith(prefix+'/'));
  if (!route) return res.status(404).json({error:'Unknown API route'});
  const target = new URL(req.originalUrl, process.env[route[1]]);
  const proxy = http.request(target, {method:req.method, headers:{...req.headers, host:target.host}}, upstream => {
    res.writeHead(upstream.statusCode, upstream.headers);
    upstream.pipe(res);
  });
  proxy.on('error', () => { if (!res.headersSent) res.status(502).json({error:'Upstream unavailable'}); else res.end(); });
  req.pipe(proxy);
});
app.listen(process.env.PORT || 8080);
