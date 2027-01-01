import {createServer} from 'node:http';import express from 'express';import path from 'node:path';import {fileURLToPath} from 'node:url';import {createProxyMiddleware} from 'http-proxy-middleware';
const here=path.dirname(fileURLToPath(import.meta.url));const app=express();const apiTarget=process.env.API_TARGET||'http://127.0.0.1:4000';
app.use(createProxyMiddleware({pathFilter:['/api','/socket.io'],target:apiTarget,changeOrigin:true,ws:true}));app.use(express.static(path.join(here,'dist'),{index:false}));app.get('*',(req,res)=>res.sendFile(path.join(here,'dist/index.html')));
const server=createServer(app);server.listen(Number(process.env.PORT||8080),()=>console.log('QR System web server ready; API proxy:',apiTarget));
