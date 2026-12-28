import React, {useState} from 'react';
import {createRoot} from 'react-dom/client';

function App(){
  const [token,setToken]=useState(''),[result,setResult]=useState('');
  const [username,setUsername]=useState(''),[email,setEmail]=useState(''),[password,setPassword]=useState('');
  const [name,setName]=useState('Trail Runner'),[quantity,setQuantity]=useState('1');
  const [phone,setPhone]=useState(''),[address,setAddress]=useState('');
  async function request(method,path,body,auth){
    const headers=new Headers({'Content-Type':'application/json'});
    if(auth)headers.set('Authorization','Bearer '+auth);
    const response=await fetch(path,{method,headers,...(body?{body:JSON.stringify(body)}:{})});
    const data=await response.json();
    const orders=data.orders?.length;
    const summary=!response.ok?'请求未完成':orders!=null?'已查询 '+orders+' 笔订单':data.data?.orderCode?'订单已创建 · '+data.data.orderCode:'注册成功';
    setResult(summary+'　HTTP '+response.status);
    return response.ok?data:null;
  }
  async function signUp(e){
    e.preventDefault();
    const data=await request('POST','/api/auth/register',{username,email,password,name:username});
    if(data?.data?.token)setToken(data.data.token);
  }
  async function createOrder(e){
    e.preventDefault();
    await request('POST','/api/orders',{items:[{productId:1,name,price:100000,quantity:Number(quantity)}],
      shippingAddress:{fullName:username,phone,street:address},paymentMethod:'cod'},token);
  }
  const field=(label,value,set,type='text')=><label style={{display:'block',margin:'10px 0'}}>{label} <input required type={type} value={value} onChange={e=>set(e.target.value)}/></label>;
  return <main style={{fontFamily:'system-ui',maxWidth:760,margin:'40px auto',padding:24}}>
    <style>{'body{margin:0;color:#143d36;background:#f7faf8}form{margin:14px 0;padding:16px 18px;border:1px solid #d2e2dc;border-radius:12px;background:white}h1{font-size:24px;margin:0}h2{font-size:16px;margin:0}input{float:right;width:60%;box-sizing:border-box;border-radius:5px;padding:5px 8px;border:1px solid #b8d2c9}label{line-height:30px;font-size:13px}button{border:none;background:#126b59;color:white;border-radius:6px;padding:9px 14px;cursor:pointer}button:disabled{opacity:.48}p,pre{font:14px/1.5 system-ui;color:#38665d}'}</style>
    <h1>THSport · 订单与通知</h1><p>本地 API 表单 · 注册临时账号后提交订单，查询原服务返回的订单数量。</p>
    <form onSubmit={signUp}><h2>Sign Up</h2>{field('Username',username,setUsername)}{field('Email',email,setEmail,'email')}{field('Password',password,setPassword,'password')}<button type="submit">Sign Up</button></form>
    <form onSubmit={createOrder}><h2>Create Order</h2>{field('Name',name,setName)}{field('Quantity',quantity,setQuantity,'number')}{field('Phone',phone,setPhone,'tel')}{field('Address',address,setAddress)}<button disabled={!token} type="submit">Create Order</button></form>
    <p><button disabled={!token} onClick={()=>request('GET','/api/orders',null,token)}>List Orders</button></p>
    <pre style={{whiteSpace:'pre-wrap'}}>{result}</pre>
  </main>;
}
createRoot(document.getElementById('root')).render(<App/>);
