import { Router } from 'express';
import crypto from 'node:crypto';
import QRCode from 'qrcode';
import {config} from './config.js';
import { z } from 'zod';
import { Tenant, Branch, Category, Product, Table, Order, Payment, User, AuditLog, PrintJob, CashSession } from './models.js';
import { roles, branchScope } from './auth.js';

export const operationsRouter = Router();
operationsRouter.use(branchScope);

operationsRouter.get('/branches',roles('MANAGER','KITCHEN','WAITER','CASHIER'),async(req,res,next)=>{try{res.json(await Branch.find({_id:{$in:req.user.branchIds},tenantId:req.user.tenantId,status:'ACTIVE'}).select('name slug').sort({name:1}).lean())}catch(e){next(e)}});
operationsRouter.get('/overview', roles('MANAGER','KITCHEN','WAITER','CASHIER','PLATFORM_ADMIN'), async (req,res,next) => {
  try {
    const scope={tenantId:req.user.tenantId,branchId:req.branchId};
    const [orders,tables,products,payments]=await Promise.all([
      Order.find(scope).sort({createdAt:-1}).limit(150).lean(),
      Table.countDocuments({...scope,active:true}),
      Product.countDocuments({tenantId:req.user.tenantId,available:true,$or:[{branchId:null},{branchId:req.branchId}]}),
      Payment.aggregate([{$match:{...scope,createdAt:{$gte:new Date(new Date().setHours(0,0,0,0))}}},{$group:{_id:null,total:{$sum:'$amountMinor'}}}])
    ]);
    res.json({orders,tables,products,todayCashMinor:payments[0]?.total||0});
  } catch(e){next(e);}
});

operationsRouter.get('/catalog', roles('MANAGER','WAITER'), async(req,res,next)=>{
  try {const [products,tables]=await Promise.all([
    Product.find({tenantId:req.user.tenantId,available:true,$or:[{branchId:null},{branchId:req.branchId}]}).select('name priceMinor').sort({name:1}).lean(),
    Table.find({tenantId:req.user.tenantId,branchId:req.branchId,active:true}).select('label').sort({label:1}).lean()
  ]);res.json({products,tables});}catch(e){next(e);}
});
operationsRouter.get('/menu', roles('MANAGER'), async(req,res,next)=>{
  try { const scope={tenantId:req.user.tenantId}; const [categories,products]=await Promise.all([
    Category.find({...scope,$or:[{branchId:null},{branchId:req.branchId}]}).sort({sortOrder:1}).lean(),
    Product.find({...scope,$or:[{branchId:null},{branchId:req.branchId}]}).sort({name:1}).lean()
  ]); res.json({categories,products}); } catch(e){next(e);}
});
operationsRouter.post('/categories', roles('MANAGER'), async(req,res,next)=>{
  try { const b=z.object({name:z.string().trim().min(2).max(80),sortOrder:z.number().int().optional()}).parse(req.body);
    const row=await Category.create({...b,tenantId:req.user.tenantId,branchId:req.branchId});try{await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'CATEGORY_CREATED',entityType:'Category',entityId:String(row._id),ip:req.ip})}catch{}res.status(201).json(row);
  } catch(e){next(e);}
});
operationsRouter.patch('/categories/:id', roles('MANAGER'), async(req,res,next)=>{
  try { const b=z.object({name:z.string().trim().min(2).max(80).optional(),active:z.boolean().optional(),sortOrder:z.number().int().optional()}).parse(req.body);
    const c=await Category.findOneAndUpdate({_id:req.params.id,tenantId:req.user.tenantId,$or:[{branchId:null},{branchId:req.branchId}]},{$set:b},{new:true,runValidators:true});
    if(!c)return res.status(404).json({error:'Category not found'});res.json(c);
  } catch(e){next(e);}
});
operationsRouter.post('/products', roles('MANAGER'), async(req,res,next)=>{
  try { const b=z.object({categoryId:z.string(),name:z.string().trim().min(2).max(100),description:z.string().max(500).optional(),priceMinor:z.number().int().min(0),station:z.enum(['KITCHEN','BAR','DESSERT','OTHER']).optional(),available:z.boolean().optional()}).parse(req.body);
    const c=await Category.findOne({_id:b.categoryId,tenantId:req.user.tenantId,active:true,$or:[{branchId:null},{branchId:req.branchId}]});if(!c)return res.status(400).json({error:'Choose an active category'});
    const row=await Product.create({...b,tenantId:req.user.tenantId,branchId:req.branchId,currency:(await Tenant.findById(req.user.tenantId).select('currency')).currency});try{await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'PRODUCT_CREATED',entityType:'Product',entityId:String(row._id),details:{priceMinor:row.priceMinor},ip:req.ip})}catch{}res.status(201).json(row);
  } catch(e){next(e);}
});
operationsRouter.patch('/products/:id', roles('MANAGER'), async(req,res,next)=>{
  try { const b=z.object({categoryId:z.string().optional(),name:z.string().trim().min(2).max(100).optional(),description:z.string().max(500).optional(),priceMinor:z.number().int().min(0).optional(),station:z.enum(['KITCHEN','BAR','DESSERT','OTHER']).optional(),available:z.boolean().optional()}).parse(req.body);
    if(b.categoryId&&!await Category.exists({_id:b.categoryId,tenantId:req.user.tenantId,$or:[{branchId:null},{branchId:req.branchId}]}))return res.status(400).json({error:'Invalid category'});
    const p=await Product.findOneAndUpdate({_id:req.params.id,tenantId:req.user.tenantId,branchId:req.branchId},{$set:b},{new:true,runValidators:true});
    if(!p)return res.status(404).json({error:'Product not found'});res.json(p);
  } catch(e){next(e);}
});
operationsRouter.get('/tables', roles('MANAGER','WAITER'), async(req,res,next)=>{
  try {res.json(await Table.find({tenantId:req.user.tenantId,branchId:req.branchId}).select('-publicToken').sort({label:1}).lean());}catch(e){next(e);}
});
operationsRouter.get('/tables/:id/qr',roles('MANAGER'),async(req,res,next)=>{try{const table=await Table.findOne({_id:req.params.id,tenantId:req.user.tenantId,branchId:req.branchId,active:true}).select('+publicToken');if(!table)return res.status(404).json({error:'Active table not found'});const tenant=await Tenant.findById(req.user.tenantId).select('slug');const url=new URL('/menu/'+tenant.slug,config.webOrigin);url.searchParams.set('table',table.publicToken);url.searchParams.set('branchId',String(table.branchId));const dataUrl=await QRCode.toDataURL(url.toString(),{errorCorrectionLevel:'M',margin:2,width:480});res.json({url:url.toString(),dataUrl,label:table.label})}catch(e){next(e)}});
operationsRouter.post('/tables', roles('MANAGER'), async(req,res,next)=>{
  try {const b=z.object({label:z.string().trim().min(1).max(40)}).parse(req.body);
    const table=await Table.create({tenantId:req.user.tenantId,branchId:req.branchId,label:b.label,publicToken:crypto.randomBytes(24).toString('hex')});
    try{await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'TABLE_CREATED',entityType:'Table',entityId:String(table._id),ip:req.ip})}catch{}res.status(201).json({id:table._id,label:table.label,menuUrl:'/menu/'+(await Tenant.findById(req.user.tenantId).select('slug')).slug+'?table='+table.publicToken+'&branchId='+req.branchId});
  }catch(e){next(e);}
});
operationsRouter.patch('/tables/:id', roles('MANAGER'), async(req,res,next)=>{
  try {const b=z.object({label:z.string().trim().min(1).max(40).optional(),active:z.boolean().optional()}).parse(req.body);
    const t=await Table.findOneAndUpdate({_id:req.params.id,tenantId:req.user.tenantId,branchId:req.branchId},{$set:b},{new:true});
    if(!t)return res.status(404).json({error:'Table not found'});res.json({id:t._id,label:t.label,active:t.active});
  }catch(e){next(e);}
});
operationsRouter.post('/orders', roles('WAITER','MANAGER'), async(req,res,next)=>{
  try {const b=z.object({tableId:z.string().optional(),items:z.array(z.object({productId:z.string(),quantity:z.number().int().min(1).max(50),note:z.string().max(300).optional()})).min(1).max(40)}).parse(req.body);
    if(b.tableId&&!await Table.exists({_id:b.tableId,tenantId:req.user.tenantId,branchId:req.branchId,active:true}))return res.status(400).json({error:'Invalid table'});
    const products=await Product.find({tenantId:req.user.tenantId,available:true,_id:{$in:b.items.map(i=>i.productId)},$or:[{branchId:null},{branchId:req.branchId}]});
    const map=new Map(products.map(p=>[String(p._id),p]));let totalMinor=0;
    const items=b.items.map(i=>{const p=map.get(i.productId);if(!p)throw Object.assign(new Error('A selected item is unavailable'),{status:400});totalMinor+=p.priceMinor*i.quantity;return {productId:p._id,name:p.name,quantity:i.quantity,unitPriceMinor:p.priceMinor,station:p.station||'KITCHEN',note:i.note||''};});
    const order=await Order.create({tenantId:req.user.tenantId,branchId:req.branchId,tableId:b.tableId,orderNumber:'ST-'+crypto.randomBytes(4).toString('hex').toUpperCase(),source:'WAITER',createdBy:req.user._id,items,totalMinor,currency:(await Tenant.findById(req.user.tenantId).select('currency')).currency,trackingToken:crypto.randomBytes(24).toString('hex')});
    try{for(const station of [...new Set(order.items.map(i=>i.station||'KITCHEN'))]){const stationItems=order.items.filter(i=>(i.station||'KITCHEN')===station);await PrintJob.create({tenantId:order.tenantId,branchId:order.branchId,orderId:order._id,printerKey:station.toLowerCase(),payload:{orderNumber:order.orderNumber,source:order.source,station,items:stationItems.map(i=>({name:i.name,quantity:i.quantity,note:i.note||''})),totalMinor:stationItems.reduce((sum,i)=>sum+i.unitPriceMinor*i.quantity,0),currency:order.currency,createdAt:order.createdAt}})}}catch(printError){console.error('Unable to queue station print tickets:',printError.message)}try{await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'ORDER_CREATED',entityType:'Order',entityId:String(order._id),details:{source:'WAITER',totalMinor:order.totalMinor},ip:req.ip})}catch(auditError){console.error('Unable to write order audit:',auditError.message)}req.app.get('io')?.to('branch:'+req.branchId).emit('order:new',order);res.status(201).json(order);
  }catch(e){next(e);}
});
operationsRouter.get('/staff', roles('MANAGER'), async(req,res,next)=>{
  try {res.json(await User.find({tenantId:req.user.tenantId,branchIds:req.branchId}).select('name email role active branchIds').lean());}catch(e){next(e);}
});
operationsRouter.patch('/staff/:id', roles('MANAGER'), async(req,res,next)=>{
  try {const b=z.object({role:z.enum(['MANAGER','KITCHEN','WAITER','CASHIER']),active:z.boolean().optional()}).parse(req.body);
    const u=await User.findOneAndUpdate({_id:req.params.id,tenantId:req.user.tenantId,branchIds:req.branchId},{$set:b},{new:true}).select('name email role active');
    if(!u)return res.status(404).json({error:'Staff member not found'});res.json(u);
  }catch(e){next(e);}
});

operationsRouter.patch('/orders/:id/items/:itemId/status',roles('KITCHEN','MANAGER'),async(req,res,next)=>{try{const b=z.object({status:z.enum(['PREPARING','READY','SERVED','CANCELLED'])}).parse(req.body);const order=await Order.findOne({_id:req.params.id,tenantId:req.user.tenantId,branchId:req.branchId});if(!order)return res.status(404).json({error:'Order not found'});const item=order.items.id(req.params.itemId);if(!item)return res.status(404).json({error:'Item not found'});const allowedNext={PENDING:['PREPARING','CANCELLED'],PREPARING:['READY','CANCELLED'],READY:['SERVED','CANCELLED'],SERVED:[],CANCELLED:[]};if(req.user.role==='KITCHEN'&&!(allowedNext[item.status]||[]).includes(b.status))return res.status(409).json({error:'Invalid kitchen item transition'});item.status=b.status;const states=order.items.map(x=>x.status);order.status=states.every(x=>['READY','SERVED','CANCELLED'].includes(x))?'READY':states.some(x=>['READY','SERVED'].includes(x))?'PARTIALLY_READY':states.some(x=>x==='PREPARING')?'PREPARING':'PENDING';await order.save();await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'ORDER_ITEM_'+b.status,entityType:'Order',entityId:String(order._id),details:{itemId:String(item._id)},ip:req.ip});req.app.get('io')?.to('branch:'+req.branchId).emit('order:updated',order);res.json(order)}catch(e){next(e)}});
operationsRouter.patch('/orders/:id/status',roles('WAITER','MANAGER'),async(req,res,next)=>{try{const b=z.object({status:z.enum(['SERVED','COMPLETED','CANCELLED','ACCEPTED'])}).parse(req.body);const existing=await Order.findOne({_id:req.params.id,tenantId:req.user.tenantId,branchId:req.branchId});if(!existing)return res.status(404).json({error:'Order not found'});if(req.user.role==='WAITER'&&b.status==='SERVED'&&!existing.items.every(i=>['READY','SERVED'].includes(i.status)))return res.status(409).json({error:'All items must be ready before serving'});const order=await Order.findOneAndUpdate({_id:req.params.id,tenantId:req.user.tenantId,branchId:req.branchId},{$set:{status:b.status}},{new:true,runValidators:true});if(!order)return res.status(404).json({error:'Order not found'});await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'ORDER_'+b.status,entityType:'Order',entityId:String(order._id),ip:req.ip});req.app.get('io')?.to('branch:'+req.branchId).emit('order:updated',order);res.json(order)}catch(e){next(e)}});
operationsRouter.post('/orders/:id/cash',roles('CASHIER','MANAGER'),async(req,res,next)=>{try{const b=z.object({amountMinor:z.number().int().min(1)}).parse(req.body);const order=await Order.findOne({_id:req.params.id,tenantId:req.user.tenantId,branchId:req.branchId});if(!order)return res.status(404).json({error:'Order not found'});if(b.amountMinor>order.totalMinor)return res.status(400).json({error:'Payment exceeds order total'});const session=await CashSession.findOne({tenantId:req.user.tenantId,branchId:req.branchId,status:'OPEN'});if(!session)return res.status(409).json({error:'Open a cash session before recording payments'});const updated=await Order.findOneAndUpdate({_id:order._id,tenantId:req.user.tenantId,branchId:req.branchId,$or:[{paidMinor:{$lte:order.totalMinor-b.amountMinor}},{paidMinor:{$exists:false}}]},{$inc:{paidMinor:b.amountMinor},$set:{paymentStatus:(order.paidMinor||0)+b.amountMinor===order.totalMinor?'PAID':'PARTIALLY_PAID'}},{new:true});if(!updated)return res.status(409).json({error:'Payment exceeds outstanding balance or order was updated'});try{await Payment.create({tenantId:req.user.tenantId,branchId:req.branchId,orderId:order._id,amountMinor:b.amountMinor,method:'CASH',receivedBy:req.user._id,cashSessionId:session._id})}catch(error){await Order.updateOne({_id:order._id},{$inc:{paidMinor:-b.amountMinor},$set:{paymentStatus:(order.paidMinor||0)===0?'UNPAID':'PARTIALLY_PAID'}});throw error}try{await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'CASH_PAYMENT_RECORDED',entityType:'Order',entityId:String(order._id),details:{amountMinor:b.amountMinor},ip:req.ip})}catch(auditError){console.error('Unable to write payment audit:',auditError.message)}req.app.get('io')?.to('branch:'+req.branchId).emit('payment:updated',{orderId:order._id,paymentStatus:updated.paymentStatus});res.status(201).json({paymentStatus:updated.paymentStatus,outstandingMinor:updated.totalMinor-updated.paidMinor})}catch(e){next(e)}});
operationsRouter.get('/audit',roles('MANAGER'),async(req,res,next)=>{try{res.json(await AuditLog.find({tenantId:req.user.tenantId,branchId:req.branchId}).sort({createdAt:-1}).limit(200).lean())}catch(e){next(e)}});


operationsRouter.get('/cash/session',roles('CASHIER','MANAGER','WAITER'),async(req,res,next)=>{try{const session=await CashSession.findOne({tenantId:req.user.tenantId,branchId:req.branchId,status:'OPEN'}).lean();if(!session)return res.json(null);const total=await Payment.aggregate([{$match:{cashSessionId:session._id}},{$group:{_id:null,total:{$sum:'$amountMinor'}}}]);res.json({...session,expectedAmountMinor:session.openingAmountMinor+(total[0]?.total||0)})}catch(e){next(e)}});
operationsRouter.post('/cash/session/open',roles('CASHIER','MANAGER'),async(req,res,next)=>{try{const b=z.object({openingAmountMinor:z.number().int().min(0).default(0),notes:z.string().max(300).optional()}).parse(req.body||{});const session=await CashSession.create({tenantId:req.user.tenantId,branchId:req.branchId,openedBy:req.user._id,openingAmountMinor:b.openingAmountMinor,notes:b.notes||''});await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'CASH_SESSION_OPENED',entityType:'CashSession',entityId:String(session._id),details:{openingAmountMinor:b.openingAmountMinor},ip:req.ip});res.status(201).json(session)}catch(e){next(e)}});
operationsRouter.post('/cash/session/close',roles('CASHIER','MANAGER'),async(req,res,next)=>{try{const b=z.object({countedAmountMinor:z.number().int().min(0),notes:z.string().max(300).optional()}).parse(req.body);const session=await CashSession.findOne({tenantId:req.user.tenantId,branchId:req.branchId,status:'OPEN'});if(!session)return res.status(404).json({error:'No open cash session'});const totals=await Payment.aggregate([{$match:{cashSessionId:session._id}},{$group:{_id:null,total:{$sum:'$amountMinor'}}}]);const expected=session.openingAmountMinor+(totals[0]?.total||0);session.expectedAmountMinor=expected;session.countedAmountMinor=b.countedAmountMinor;session.differenceMinor=b.countedAmountMinor-expected;session.status='CLOSED';session.closedAt=new Date();session.closedBy=req.user._id;if(b.notes)session.notes=b.notes;await session.save();await AuditLog.create({tenantId:req.user.tenantId,branchId:req.branchId,actorId:req.user._id,actorRole:req.user.role,action:'CASH_SESSION_CLOSED',entityType:'CashSession',entityId:String(session._id),details:{expectedAmountMinor:expected,countedAmountMinor:b.countedAmountMinor,differenceMinor:session.differenceMinor},ip:req.ip});res.json(session)}catch(e){next(e)}});
operationsRouter.get('/cash/sessions',roles('MANAGER'),async(req,res,next)=>{try{res.json(await CashSession.find({tenantId:req.user.tenantId,branchId:req.branchId}).sort({openedAt:-1}).limit(100).lean())}catch(e){next(e)}});
operationsRouter.get('/reports/daily', roles('MANAGER','CASHIER'), async(req,res,next)=>{
  try {const from=new Date();from.setHours(0,0,0,0);const [orders,payments]=await Promise.all([
    Order.aggregate([{$match:{tenantId:req.user.tenantId,branchId:req.branchId,createdAt:{$gte:from}}},{$group:{_id:'$status',count:{$sum:1},salesMinor:{$sum:'$totalMinor'}}}]),
    Payment.aggregate([{$match:{tenantId:req.user.tenantId,branchId:req.branchId,createdAt:{$gte:from}}},{$group:{_id:'$method',count:{$sum:1},amountMinor:{$sum:'$amountMinor'}}}])
  ]);res.json({date:from.toISOString().slice(0,10),orders,payments});
  }catch(e){next(e);}
});
