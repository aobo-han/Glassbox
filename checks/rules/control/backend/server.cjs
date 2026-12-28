// Synthetic acceptance control. SQL intentionally has no CHECK constraints.
const express = require('express');
const {Pool} = require('pg');
const app = express();
const pool = new Pool({connectionString: process.env.DATABASE_URL});
app.use(express.json());
app.post('/api/quantities', async (req,res,next)=>{
  try {
    const quantity=Number(req.body.quantity);
    const {rows}=await pool.query('INSERT INTO quantities (quantity) VALUES ($1) RETURNING id, quantity',[quantity]);
    res.status(201).json(rows[0]);
  } catch(e){next(e);}
});
app.post('/api/durations', async (req,res,next)=>{
  try {
    const duration=Number(req.body.duration);
    const {rows}=await pool.query('INSERT INTO durations (duration) VALUES ($1) RETURNING id, duration',[duration]);
    res.status(201).json(rows[0]);
  } catch(e){next(e);}
});
app.use((err,req,res,next)=>res.status(500).json({error:'Database operation failed'}));
app.listen(process.env.PORT || 5000);
