'use strict';
// Cliente WS mínimo para el smoke en Node 18/20; solo módulos estándar.
const http=require('node:http');const https=require('node:https');const crypto=require('node:crypto');
class SmokeWebSocket {
 constructor(address){this.listeners=new Map();this.buffer=Buffer.alloc(0);this.fragment='';const url=new URL(address);const secure=url.protocol==='wss:';url.protocol=secure?'https:':'http:';const key=crypto.randomBytes(16).toString('base64');this.request=(secure?https:http).get(url,{headers:{Connection:'Upgrade',Upgrade:'websocket','Sec-WebSocket-Version':'13','Sec-WebSocket-Key':key}});
 this.request.on('error',e=>this.emit('error',{message:e.message}));this.request.on('response',()=>this.emit('error',{message:'WS no aceptado'}));this.request.on('upgrade',(response,socket,head)=>{const expected=crypto.createHash('sha1').update(key+'258EAFA5-E914-47DA-95CA-C5AB0DC85B11').digest('base64');if(response.headers['sec-websocket-accept']!==expected){socket.destroy();return this.emit('error',{message:'Handshake WS inválido'});}this.socket=socket;socket.on('data',data=>this.receive(data));socket.on('error',e=>this.emit('error',{message:e.message}));if(head.length)this.receive(head);});
 }
 addEventListener(type,fn,options={}){if(!this.listeners.has(type))this.listeners.set(type,new Map());this.listeners.get(type).set(fn,options.once===true);}
 removeEventListener(type,fn){this.listeners.get(type)?.delete(fn);}
 emit(type,event){for(const[fn,once]of this.listeners.get(type)||[]){if(once)this.removeEventListener(type,fn);fn(event);}}
 receive(data){this.buffer=Buffer.concat([this.buffer,data]);while(this.buffer.length>=2){const b=this.buffer,opcode=b[0]&15,fin=!!(b[0]&128);let size=b[1]&127,offset=2;if(size===126){if(b.length<4)return;size=b.readUInt16BE(2);offset=4;}else if(size===127){if(b.length<10)return;const n=b.readBigUInt64BE(2);if(n>65536n){this.close();return this.emit('error',{message:'WS payload excesivo'});}size=Number(n);offset=10;}if(b[1]&128){this.close();return this.emit('error',{message:'Servidor WS no debe enmascarar frames'});}if(b.length<offset+size)return;const payload=b.subarray(offset,offset+size);this.buffer=b.subarray(offset+size);if(opcode===9)this.send(10,payload);else if(opcode===8){this.close();return;}else if(opcode===1||opcode===0){this.fragment+=payload.toString('utf8');if(fin){this.emit('message',{data:this.fragment});this.fragment='';}}}}
 send(opcode,payload){if(!this.socket||this.socket.destroyed)return;const mask=crypto.randomBytes(4),header=Buffer.from([128|opcode,128|payload.length]);const masked=Buffer.from(payload);for(let i=0;i<masked.length;i++)masked[i]^=mask[i%4];this.socket.write(Buffer.concat([header,mask,masked]));}
 close(){this.send(8,Buffer.alloc(0));this.socket?.end();if(!this.socket)this.request.destroy();}
}
module.exports=SmokeWebSocket;
