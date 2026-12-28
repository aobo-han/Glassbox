// Synthetic acceptance control, not an upstream project.
import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';

function Control({field}) {
  const [value,setValue]=useState(field==='quantity'?'3':'7');
  const [result,setResult]=useState('');
  const noun=field==='quantity'?'Quantity':'Duration';
  async function save() {
    const response=await fetch(field==='quantity'?'/api/quantities':'/api/durations',{
      method:'POST',headers:{'Content-Type':'application/json'},
      body:JSON.stringify({[field]:Number(value)})
    });
    const data=await response.json();
    setResult(response.ok?'Saved '+data[field]:'Save failed');
  }
  return <form onSubmit={e=>{e.preventDefault();save();}}>
    <h2>{noun}</h2>
    <label htmlFor={field}>{noun}</label>
    {field==='quantity'
      ? <input id="quantity" name="quantity" type="number" min="3" required value={value}
          onChange={e=>setValue(e.target.value)}/>
      : <input id="duration" name="duration" type="number" min="7" required value={value}
          onChange={e=>setValue(e.target.value)}/>}
    {field==='quantity'
      ? <button type="submit">Add Quantity</button>
      : <button type="submit" onClick={e=>{e.preventDefault();save();}}>Add Duration</button>}
    <output>{result}</output>
  </form>;
}
function App(){return <main>
  <h1>Synthetic rule controls</h1>
  <p>Test fixtures only; not an open source application.</p>
  <Control field="quantity"/>
  <Control field="duration"/>
</main>}
createRoot(document.getElementById('root')).render(<App/>);
