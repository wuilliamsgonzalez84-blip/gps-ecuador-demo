'use strict';
// TLS transport only; the existing receiver remains responsible for IMEI and AVL validation.
const tls=require('node:tls');
const net=require('node:net');
const fs=require('node:fs');
function createBridge({key,cert,receiverPort=5028,maxConnections=32,idleMs=90000}){
  if(!key||!cert) throw new Error('TLS certificate and key required');
  if(!Number.isInteger(receiverPort)||receiverPort<1||receiverPort>65535) throw new Error('Invalid receiver port');
  const server=tls.createServer({key,cert,minVersion:'TLSv1.2',handshakeTimeout:10000},client=>{
    const upstream=net.createConnection({host:'127.0.0.1',port:receiverPort});
    const close=()=>{client.destroy();upstream.destroy();};
    client.setTimeout(idleMs); upstream.setTimeout(idleMs);
    for(const socket of [client,upstream]){
      socket.once('error',close);
      socket.once('timeout',close);
      socket.once('close',close);
    }
    client.pipe(upstream); upstream.pipe(client);
  });
  server.maxConnections=maxConnections;
  // Do not log packets, IP addresses, certificates, identifiers or locations.
  server.on('tlsClientError',(_err,socket)=>socket.destroy());
  return server;
}
if(require.main===module){
  const keyPath=process.env.GPS_TLS_KEY_FILE,certPath=process.env.GPS_TLS_CERT_FILE;
  if(!keyPath||!certPath)throw new Error('Configure private certificate paths first');
  const host=process.env.GPS_TLS_BIND||'127.0.0.1';
  const port=Number(process.env.GPS_TLS_PORT||5528);
  if(!Number.isInteger(port)||port<1024||port>65535||port===5028)throw new Error('Invalid TLS port');
  if(host!=='127.0.0.1'&&host!=='::1'&&process.env.GPS_TLS_ENABLE_REMOTE!=='yes')throw new Error('Remote TLS requires explicit activation');
  const server=createBridge({key:fs.readFileSync(keyPath),cert:fs.readFileSync(certPath)});
  server.on('error',()=>{console.error('GPS TLS bridge failed');process.exitCode=1;});
  server.listen(port,host,()=>console.log('GPS TLS bridge listening'));
}
module.exports={createBridge};
