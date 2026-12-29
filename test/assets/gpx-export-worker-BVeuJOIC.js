(function(){let e=self;e.onmessage=function(t){let n=t.data.fieldNames.indexOf(`time`),r=t.data.fieldNames.indexOf(`GPS_coord[0]`),i=t.data.fieldNames.indexOf(`GPS_coord[1]`),a=t.data.fieldNames.indexOf(`GPS_altitude`);function o(e){let o=Math.floor(Number(e[n])/1e3),s=Number(e[r])/1e7,c=Number(e[i])/1e7,l=Number(e[a])/10,u=new Date(t.data.sysConfig[`Log start datetime`]);return u.setTime(u.getTime()+o),`<trkpt lat="${s}" lon="${c}"><ele>${l}</ele><time>${u.toISOString()}</time></trkpt>\n`}let s=``,c=null,l=null;for(let e of t.data.frames)for(let t of e)t[r]&&t[i]&&(l=t,!(c&&t[r]===c[r]&&t[i]===c[i]&&t[a]===c[a])&&(c=t,s+=o(t)));l&&l!==c&&(s+=o(l));let u=`  <trk>
    <trkseg>
      ${s}
    </trkseg>
  </trk>`;e.postMessage(`<?xml version="1.0" encoding="UTF-8"?>
<gpx xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance" xmlns="http://www.topografix.com/GPX/1/1" xsi:schemaLocation="http://www.topografix.com/GPX/1/1 http://www.topografix.com/GPX/1/1/gpx.xsd http://www.topografix.com/GPX/gpx_style/0/2 http://www.topografix.com/GPX/gpx_style/0/2/gpx_style.xsd" xmlns:gpx_style="http://www.topografix.com/GPX/gpx_style/0/2" 
  version="1.1" 
  creator="https://github.com/betaflight/betaflight-configurator">
  <metadata>
    <author>
      <name>Betaflight App</name>
      <link href="https://github.com/betaflight/betaflight-configurator"></link>
    </author>
  </metadata>\n${u}\n</gpx>`)}})();