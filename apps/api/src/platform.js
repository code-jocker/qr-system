import {Router} from 'express';import crypto from 'node:crypto';
import bcrypt from 'bcryptjs';
import {z} from 'zod';
import {Tenant,Branch,User,Order,Payment,StaffInvite,AuditLog} from './models.js';
import {roles} from './auth.js';import {config} from './config.js';

export const platformRouter=Router();
platformRouter.use(roles('PLATFORM_ADMIN'));

platformRouter.get('/overview',async(req,res,next)=>{
 try{
  const [tenants,activeTenants,branches,orders,paymentsCount]=await Promise.all([
   Tenant.countDocuments(),Tenant.countDocuments({status:'ACTIVE'}),Branch.countDocuments(),
   Order.countDocuments({createdAt:{$gte:new Date(Date.now()-30*86400000)}}),
   Payment.countDocuments({createdAt:{$gte:new Date(Date.now()-30*86400000)}})
  ]);
  res.json({tenants,activeTenants,branches,ordersLast30Days:orders,paymentsLast30Days:paymentsCount});
 }catch(e){next(e);}
});
platformRouter.get('/tenants',async(req,res,next)=>{
 try{const rows=await Tenant.find().sort({createdAt:-1}).lean();const counts=await Branch.aggregate([{$group:{_id:'$tenantId',count:{$sum:1}}}]);const map=new Map(counts.map(x=>[String(x._id),x.count]));res.json(rows.map(t=>({...t,branchCount:map.get(String(t._id))||0})));}catch(e){next(e);}
});
platformRouter.post('/tenants',async(req,res,next)=>{
 try{
  const b=z.object({name:z.string().trim().min(2).max(120),slug:z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60),currency:z.string().trim().length(3).default('RWF'),plan:z.enum(['STARTER','GROWTH','ENTERPRISE']).default('STARTER')}).parse(req.body);
  if(await Tenant.exists({slug:b.slug}))return res.status(409).json({error:'Tenant slug already exists'});
  const tenant=await Tenant.create({...b,status:'ACTIVE'});
  res.status(201).json(tenant);
 }catch(e){next(e);}
});
platformRouter.patch('/tenants/:id',async(req,res,next)=>{
 try{
  const b=z.object({name:z.string().trim().min(2).max(120).optional(),status:z.enum(['ACTIVE','SUSPENDED']).optional(),plan:z.enum(['STARTER','GROWTH','ENTERPRISE']).optional(),subscriptionStatus:z.enum(['TRIALING','ACTIVE','PAST_DUE','CANCELLED']).optional(),trialEndsAt:z.coerce.date().nullable().optional(),currentPeriodEnd:z.coerce.date().nullable().optional(),currency:z.string().trim().length(3).optional()}).parse(req.body);
  const t=await Tenant.findByIdAndUpdate(req.params.id,{$set:b},{new:true,runValidators:true});
  if(!t)return res.status(404).json({error:'Tenant not found'});res.json(t);
 }catch(e){next(e);}
});
platformRouter.get('/tenants/:id/branches',async(req,res,next)=>{
 try{if(!await Tenant.exists({_id:req.params.id}))return res.status(404).json({error:'Tenant not found'});res.json(await Branch.find({tenantId:req.params.id}).sort({name:1}).lean());}catch(e){next(e);}
});
platformRouter.post('/tenants/:id/branches',async(req,res,next)=>{
 try{
  const b=z.object({name:z.string().trim().min(2).max(120),slug:z.string().trim().toLowerCase().regex(/^[a-z0-9]+(?:-[a-z0-9]+)*$/).max(60)}).parse(req.body);
  const tenant=await Tenant.findById(req.params.id);if(!tenant)return res.status(404).json({error:'Tenant not found'});if(tenant.status!=='ACTIVE'||['PAST_DUE','CANCELLED'].includes(tenant.subscriptionStatus))return res.status(403).json({error:'Tenant subscription does not allow new branches'});const limits={STARTER:1,GROWTH:5,ENTERPRISE:1000};const count=await Branch.countDocuments({tenantId:tenant._id});if(count>=(limits[tenant.plan]||1))return res.status(403).json({error:'Branch limit reached for this plan'});if(await Branch.exists({tenantId:tenant._id,slug:b.slug}))return res.status(409).json({error:'Branch slug already exists'});
  const branch=await Branch.create({tenantId:tenant._id,...b,status:'ACTIVE'});res.status(201).json(branch);
 }catch(e){next(e);}
});
platformRouter.post('/branches/:id/print-agent/rotate-secret',async(req,res,next)=>{try{const branch=await Branch.findOne({_id:req.params.id,status:'ACTIVE'});if(!branch)return res.status(404).json({error:'Active branch not found'});const secret=crypto.randomBytes(32).toString('hex');branch.printAgentSecretHash=crypto.createHash('sha256').update(secret).digest('hex');await branch.save();try{await AuditLog.create({tenantId:branch.tenantId,branchId:branch._id,actorId:req.user._id,actorRole:req.user.role,action:'PRINT_AGENT_SECRET_ROTATED',entityType:'Branch',entityId:String(branch._id),ip:req.ip})}catch(auditError){console.error('Unable to write print agent audit:',auditError.message)}res.json({branchId:branch._id,agentSecret:secret,message:'Copy this secret now. It will not be shown again.'})}catch(e){next(e)}});
platformRouter.patch('/branches/:id',async(req,res,next)=>{
 try{
  const b=z.object({name:z.string().trim().min(2).max(120).optional(),status:z.enum(['ACTIVE','SUSPENDED']).optional()}).parse(req.body);
  const branch=await Branch.findByIdAndUpdate(req.params.id,{$set:b},{new:true,runValidators:true});
  if(!branch)return res.status(404).json({error:'Branch not found'});res.json(branch);
 }catch(e){next(e);}
});
platformRouter.post('/tenants/:id/invitations',async(req,res,next)=>{try{const b=z.object({branchId:z.string(),name:z.string().trim().min(2).max(100),email:z.string().email(),role:z.enum(['MANAGER','KITCHEN','WAITER','CASHIER'])}).parse(req.body);const tenant=await Tenant.findOne({_id:req.params.id,status:'ACTIVE'});if(!tenant)return res.status(404).json({error:'Active tenant not found'});if(['PAST_DUE','CANCELLED'].includes(tenant.subscriptionStatus))return res.status(403).json({error:'Subscription does not allow staff invitations'});const staffLimits={STARTER:5,GROWTH:25,ENTERPRISE:500};const staffCount=await User.countDocuments({tenantId:tenant._id});if(staffCount>=(staffLimits[tenant.plan]||5))return res.status(403).json({error:'Staff limit reached for this plan'});const branch=await Branch.findOne({_id:b.branchId,tenantId:tenant._id,status:'ACTIVE'});if(!branch)return res.status(400).json({error:'Branch does not belong to this tenant'});const email=b.email.toLowerCase();if(await User.exists({tenantId:tenant._id,email}))return res.status(409).json({error:'Email already belongs to a staff account'});const token=crypto.randomBytes(32).toString('hex');await StaffInvite.create({tenantId:tenant._id,branchId:branch._id,email,role:b.role,tokenHash:crypto.createHash('sha256').update(token).digest('hex'),expiresAt:new Date(Date.now()+24*60*60*1000),createdBy:req.user._id});try{await AuditLog.create({tenantId:tenant._id,branchId:branch._id,actorId:req.user._id,actorRole:req.user.role,action:'STAFF_INVITE_CREATED',entityType:'StaffInvite',details:{email,role:b.role},ip:req.ip})}catch(auditError){console.error('Unable to write invitation audit:',auditError.message)}res.status(201).json({email,role:b.role,expiresAt:new Date(Date.now()+24*60*60*1000),invitationUrl:new URL('/accept-invite/'+token,config.webOrigin).toString()})}catch(e){next(e)}});
platformRouter.get('/orders',async(req,res,next)=>{
 try{const limit=Math.min(Math.max(Number(req.query.limit)||100,1),250);const rows=await Order.find().sort({createdAt:-1}).limit(limit).select('-trackingToken').lean();res.json(rows);}catch(e){next(e);}
});
platformRouter.get('/staff',async(req,res,next)=>{
 try{res.json(await User.find({tenantId:{$ne:null}}).select('tenantId branchIds name email role active createdAt').sort({createdAt:-1}).limit(500).lean());}catch(e){next(e);}
});
