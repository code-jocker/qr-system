import dotenv from 'dotenv';dotenv.config();
export const config={port:Number(process.env.PORT||4000),mongoUri:process.env.MONGODB_URI||'mongodb://127.0.0.1:27017/qr_system',jwtSecret:process.env.JWT_SECRET||'local-only-change-me',webOrigin:process.env.WEB_ORIGIN||'http://localhost:5173',printAgentSecret:process.env.PRINT_AGENT_SECRET||''};
if(process.env.NODE_ENV==='production'&&(config.jwtSecret.length<32||config.jwtSecret==='local-only-change-me'||config.jwtSecret==='replace-with-a-long-random-secret'))throw new Error('Set a unique JWT_SECRET of at least 32 characters in production');
