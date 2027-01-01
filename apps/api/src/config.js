import dotenv from 'dotenv';dotenv.config();
export const config={port:Number(process.env.PORT||4000),mongoUri:process.env.MONGODB_URI||'mongodb://127.0.0.1:27017/qr_system',jwtSecret:process.env.JWT_SECRET||'local-only-change-me',webOrigin:process.env.WEB_ORIGIN||'http://localhost:5173',printAgentSecret:process.env.PRINT_AGENT_SECRET||''};
if(process.env.NODE_ENV==='production'&&config.jwtSecret==='local-only-change-me')throw new Error('Set JWT_SECRET in production');
