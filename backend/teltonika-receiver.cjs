'use strict';
const net=require('node:net');
const {decode,MAX_FIELD}=require('./teltonika-codec.cjs');
const {evaluateVehicleAlerts}=require('./lib/alert-store.cjs');
const {recordFreshGps,scanSignalAlerts}=require('./lib/signal-monitor.cjs');
// Dependency injection permits TCP protocol regression tests without the VPS or real IMEIs.
function createReceiver({db,logger=console}){
let active=0;
const server=net.createServer(socket=>{
  if(active>=64){socket.destroy();return;}
  active++;
  socket.setTimeout(90000,()=>socket.destroy());
  socket.on('error',()=>{});
  socket.on('close',()=>active--);
  let buffer=Buffer.alloc(0),deviceId=null,processing=false,rejected=false;
  async function consume(){
    if(processing||rejected)return;processing=true;socket.pause();
    try{
      while(!socket.destroyed){
        if(deviceId===null){
          if(buffer.length<2)break;
          const size=buffer.readUInt16BE(0);
          if(size!==15)throw Error('IMEI length');
          if(buffer.length<17)break;
          // 'ascii' masks the high bit on Node.js decoding. latin1 preserves invalid bytes
          // so the exact ASCII digit allowlist cannot accept an aliased IMEI.
          const imei=buffer.subarray(2,17).toString('latin1');buffer=buffer.subarray(17);
          if(!/^\d{15}$/.test(imei))throw Error('Invalid IMEI');
          const d=await db.query('SELECT id FROM devices WHERE imei=$1 AND active=true',[imei]);
          if(!d.rowCount){rejected=true;socket.end(Buffer.from([0]),()=>socket.destroy());return;}
          deviceId=d.rows[0].id;socket.write(Buffer.from([1]));
        }
        if(buffer.length<8)break;
        const len=buffer.readUInt32BE(4);
        if(buffer.readUInt32BE(0)!==0||len<3||len>MAX_FIELD)throw Error('Invalid packet header');
        if(buffer.length<len+12)break;
        const packet=buffer.subarray(0,len+12);buffer=buffer.subarray(len+12);
        const records=decode(packet);
        const c=await db.connect();
        try{
          await c.query('BEGIN');
          // Serialize each device's packet with suspension/reassignment and signal updates.
          // NO KEY UPDATE is compatible with FK key-share checks on this device.
          const d=await c.query('SELECT vehicle_id FROM devices WHERE id=$1 AND active=true FOR NO KEY UPDATE',[deviceId]);
          if(!d.rowCount)throw Error('Device disabled');
          for(const record of records){
            if(!record.valid)continue;
            const result=await c.query('INSERT INTO teltonika_received(device_id,record_digest) VALUES($1,$2) ON CONFLICT DO NOTHING RETURNING device_id',[deviceId,record.digest]);
            if(result.rowCount){await c.query('INSERT INTO positions(vehicle_id,latitude,longitude,recorded_at,speed_kmh,heading_degrees,ignition_on,movement_detected,external_mv,internal_mv) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)',[d.rows[0].vehicle_id,record.latitude,record.longitude,record.recordedAt,record.speedKmh,record.headingDegrees,record.ignitionOn,record.movementDetected,record.externalMv,record.internalMv]);
              await recordFreshGps(c,deviceId,record);
              await evaluateVehicleAlerts(c,d.rows[0].vehicle_id,record);
            }
          }
          await c.query('COMMIT');
        }catch(err){await c.query('ROLLBACK').catch(()=>{});throw err;}finally{c.release();}
        const ack=Buffer.alloc(4);ack.writeUInt32BE(records.length);if(!socket.destroyed)socket.write(ack);
      }
    }catch{logger.warn('Receiver rejected a connection or packet; no location data logged');socket.destroy();}
    finally{processing=false;if(!socket.destroyed&&!rejected)socket.resume();}
  }
  socket.on('data',chunk=>{
    if(buffer.length+chunk.length>65536){socket.destroy();return;}
    buffer=Buffer.concat([buffer,chunk]);void consume();
  });
});
return server;
}
if(require.main===module){
 const {Pool}=require('pg');
 const db=new Pool({host:'/var/run/postgresql',database:'gps_ecuador',user:'gps_receiver',max:4,connectionTimeoutMillis:5000,statement_timeout:5000});
 db.on('error',()=>console.error('Receiver database connection error'));
 let scanning=false;
 const monitor=setInterval(async()=>{
  if(scanning)return;
  scanning=true;
  try{await scanSignalAlerts(db);}catch{console.error('GPS report silence monitor failed');}
  finally{scanning=false;}
 },30000);
 monitor.unref();
 const server=createReceiver({db});
 server.on('error',()=>{console.error('Receiver listen error');process.exit(1);});
 // Keep loopback-only until the real device and its secure transport are configured.
 server.listen(5028,'127.0.0.1',()=>console.log('Teltonika TCP receiver on localhost:5028'));
}
module.exports={createReceiver};
