require('dotenv').config();
const express=require('express');
const session=require('express-session');
const rateLimit=require('express-rate-limit');
const helmet=require('helmet');
const bcrypt=require('bcryptjs');
const pg=require('pg');
const PgSession=require('connect-pg-simple')(session);
const path=require('path');

if(!process.env.DATABASE_URL) throw new Error('DATABASE_URL is required. Add your Neon PostgreSQL connection string.');
if(!process.env.SESSION_SECRET || process.env.SESSION_SECRET.length<32) throw new Error('SESSION_SECRET must be at least 32 characters.');
if(!process.env.ADMIN_PASSWORD || process.env.ADMIN_PASSWORD.length<12) throw new Error('Set a strong ADMIN_PASSWORD of at least 12 characters.');

const {Pool}=pg;
const pool=new Pool({connectionString:process.env.DATABASE_URL,ssl:{rejectUnauthorized:false},max:5});
const app=express(), PORT=process.env.PORT||3000;
const ADMIN_USER=process.env.ADMIN_USERNAME||'owner';
const ADMIN_HASH=bcrypt.hashSync(process.env.ADMIN_PASSWORD,12);

async function init(){
 await pool.query(`
 CREATE TABLE IF NOT EXISTS vegetables(
  id SERIAL PRIMARY KEY,name TEXT NOT NULL UNIQUE,price NUMERIC(10,2) NOT NULL DEFAULT 0,
  unit TEXT NOT NULL DEFAULT 'kg',stock NUMERIC(10,3) NOT NULL DEFAULT 0,active BOOLEAN NOT NULL DEFAULT TRUE
 );
 CREATE TABLE IF NOT EXISTS orders(
  id BIGSERIAL PRIMARY KEY,customer TEXT NOT NULL,phone TEXT NOT NULL,address TEXT NOT NULL,
  payment TEXT NOT NULL,items JSONB NOT NULL,total NUMERIC(12,2) NOT NULL,
  status TEXT NOT NULL DEFAULT 'New',created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
 );`);
 const {rows}=await pool.query('SELECT COUNT(*)::int AS n FROM vegetables');
 if(!rows[0].n){
  const seed=[['Tomato',30,100],['Onion',40,100],['Potato',35,100],['Green Chilli',60,30],['Carrot',50,30],['Cabbage',30,30],['Cauliflower',40,25],['Brinjal',40,30],['Ladies Finger',45,25],['Cucumber',30,30],['Beans',70,20],['Beetroot',40,20],['Bottle Gourd',30,25],['Drumstick',60,15],['Spinach',20,30],['Coriander',15,30]];
  for(const v of seed) await pool.query('INSERT INTO vegetables(name,price,unit,stock) VALUES($1,$2,$3,$4) ON CONFLICT(name) DO NOTHING',[v[0],v[1],'kg',v[2]]);
 }
}
app.use(helmet({contentSecurityPolicy:false}));
app.use(express.json({limit:'30kb'}));
app.use(session({store:new PgSession({pool,tableName:'user_sessions',createTableIfMissing:true}),secret:process.env.SESSION_SECRET,resave:false,saveUninitialized:false,cookie:{httpOnly:true,sameSite:'lax',secure:process.env.NODE_ENV==='production',maxAge:8*60*60*1000}}));
app.use(express.static(path.join(__dirname,'public')));
const loginLimiter=rateLimit({windowMs:15*60*1000,max:8,standardHeaders:true,legacyHeaders:false});
const admin=(req,res,next)=>req.session?.admin?next():res.status(401).json({error:'Please sign in as owner.'});
app.get('/api/health',(req,res)=>res.json({ok:true}));
app.get('/api/vegetables',async(req,res)=>{try{const r=await pool.query('SELECT id,name,price,unit,stock FROM vegetables WHERE active=TRUE ORDER BY name');res.json(r.rows)}catch(e){res.status(500).json({error:'Could not load vegetables.'})}});
app.post('/api/orders',async(req,res)=>{
 const {customer,phone,address,payment,items}=req.body||{};
 if(!customer||!phone||!/^[6-9]\d{9}$/.test(phone)||!address||!['Cash on Delivery','UPI'].includes(payment)||!Array.isArray(items)||!items.length)return res.status(400).json({error:'Please complete all order details using a valid 10-digit mobile number.'});
 const client=await pool.connect();
 try{
  await client.query('BEGIN');let total=0,finalItems=[];
  for(const item of items){
   const qty=Number(item.quantity),id=Number(item.id);
   if(!Number.isFinite(qty)||qty<=0||!Number.isInteger(id))throw Error('Invalid item or quantity.');
   const r=await client.query('SELECT * FROM vegetables WHERE id=$1 AND active=TRUE FOR UPDATE',[id]);
   if(!r.rowCount||qty>Number(r.rows[0].stock))throw Error('An item is unavailable or quantity exceeds stock. Refresh and try again.');
   const v=r.rows[0],line=Number(v.price)*qty;total+=line;
   finalItems.push({id:v.id,name:v.name,quantity:qty,unit:v.unit,price:Number(v.price),lineTotal:line});
   await client.query('UPDATE vegetables SET stock=stock-$1 WHERE id=$2',[qty,id]);
  }
  const o=await client.query('INSERT INTO orders(customer,phone,address,payment,items,total) VALUES($1,$2,$3,$4,$5,$6) RETURNING id,total',[customer.trim(),phone.trim(),address.trim(),payment,JSON.stringify(finalItems),total]);
  await client.query('COMMIT');res.json({id:o.rows[0].id,total:Number(o.rows[0].total),items:finalItems});
 }catch(e){await client.query('ROLLBACK');res.status(400).json({error:e.message})}finally{client.release()}
});
app.post('/api/admin/login',loginLimiter,(req,res)=>{
 const {username,password}=req.body||{};
 if(username!==ADMIN_USER||!password||!bcrypt.compareSync(password,ADMIN_HASH))return res.status(401).json({error:'Incorrect username or password.'});
 req.session.regenerate(err=>{if(err)return res.status(500).json({error:'Could not start session.'});req.session.admin=true;req.session.save(e=>e?res.status(500).json({error:'Could not save session.'}):res.json({ok:true}))});
});
app.post('/api/admin/logout',admin,(req,res)=>req.session.destroy(()=>res.json({ok:true})));
app.get('/api/admin/me',(req,res)=>res.json({authenticated:!!req.session?.admin}));
app.get('/api/admin/orders',admin,async(req,res)=>{try{const r=await pool.query('SELECT id,customer,phone,address,payment,items,total,status,created_at FROM orders ORDER BY id DESC LIMIT 300');res.json(r.rows.map(o=>({...o,total:Number(o.total)})))}catch(e){res.status(500).json({error:'Could not load orders.'})}});
app.patch('/api/admin/orders/:id',admin,async(req,res)=>{const allowed=['Accepted','Preparing','Out for delivery','Completed','Cancelled'];if(!allowed.includes(req.body.status))return res.status(400).json({error:'Invalid status.'});await pool.query('UPDATE orders SET status=$1 WHERE id=$2',[req.body.status,Number(req.params.id)]);res.json({ok:true})});
app.patch('/api/admin/vegetables/:id',admin,async(req,res)=>{
 const {price,stock}=req.body||{};
 if(price!==undefined&&(!Number.isFinite(Number(price))||Number(price)<0)||stock!==undefined&&(!Number.isFinite(Number(stock))||Number(stock)<0))return res.status(400).json({error:'Invalid price or stock.'});
 await pool.query('UPDATE vegetables SET price=COALESCE($1,price),stock=COALESCE($2,stock) WHERE id=$3',[price===undefined?null:Number(price),stock===undefined?null:Number(stock),Number(req.params.id)]);res.json({ok:true});
});
app.post('/api/admin/vegetables',admin,async(req,res)=>{const {name,price,stock,unit='kg'}=req.body||{};if(!name||!Number.isFinite(Number(price))||Number(price)<0||!Number.isFinite(Number(stock))||Number(stock)<0)return res.status(400).json({error:'Enter valid name, price and stock.'});try{const r=await pool.query('INSERT INTO vegetables(name,price,unit,stock) VALUES($1,$2,$3,$4) RETURNING id',[name.trim(),Number(price),unit,Number(stock)]);res.json({id:r.rows[0].id})}catch(e){res.status(400).json({error:'Vegetable already exists or details are invalid.'})}});
init().then(()=>app.listen(PORT,()=>console.log('Fresh Veg Market listening on '+PORT))).catch(e=>{console.error(e);process.exit(1)});
