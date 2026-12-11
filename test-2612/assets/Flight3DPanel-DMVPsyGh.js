import{$n as e,En as t,On as n,Qt as r,Sn as i,Tn as a,Vn as o,Zt as s,an as c,dr as l,fn as u,in as d,ln as f,nn as p,nr as ee,on as m,p as te,rn as h,sr as ne,t as re,tr as ie,un as g,ur as ae,wn as oe}from"./Button-Crv-ob90.js";import{$ as se,A as _,At as v,D as y,Dt as ce,E as b,F as x,H as S,J as C,N as le,O as w,Ot as T,Q as ue,T as de,Tt as fe,U as E,W as D,X as O,Y as k,Z as pe,at as me,ct as A,ft as j,gt as he,ht as M,it as N,jt as ge,k as _e,kt as P,mt as F,nt as I,q as ve,rt as L,vt as ye,yt as be,z as xe}from"./Slider-BJhUJEgO.js";import{N as Se,S as R,a as z,c as Ce,i as we,k as Te,l as Ee,n as De,o as Oe,r as ke,s as Ae,u as je}from"./main-ZqOFXZT_.js";var Me=5,Ne=1<<Ee.indexOf(`GPS_FIX`),B=1e6,Pe=150,V=5e4,Fe=8e4,Ie=5e5,Le=1e6,Re=4e4,ze=2e6,Be=1,Ve=.18,He=1050,Ue=5e5,We=2,Ge=2,Ke=15;function qe(e){let t=t=>e.getMainFieldIndexByName(t),n=t(`GPS_numSat`),r=t(`GPS_coord[0]`),i=t(`GPS_coord[1]`);if(n===void 0||r===void 0||i===void 0)return{fixes:[],baro:null,idle:null};let a=t(`baroAlt`),o=t(`rcCommand[3]`),s=new Ye(n,r,i,t(`GPS_altitude`),t(`stateFlags`)),c=a===void 0?null:new Xe(a),l=o===void 0?null:new Ze(o);for(let t of e.getChunksInTimeRange(e.getMinTime(),e.getMaxTime()))for(let e of t.frames){let t=e[1];s.add(t,e),c?.add(t,e),l?.add(t,e)}return{fixes:s.fixes(),baro:c&&$e(c.samples,l&&Qe(l,c.samples)),idle:l?.idle()??null}}function Je(e){return Number.isFinite(e)}var Ye=class{iSat;iLat;iLon;iAlt;iState;found=[];heldUntil=[];current=null;constructor(e,t,n,r,i){this.iSat=e,this.iLat=t,this.iLon=n,this.iAlt=r,this.iState=i}add(e,t){let n=t[this.iLat],r=t[this.iLon];if(!this.hasFix(t)||!Je(n)||!Je(r)){this.current=null;return}let i=this.iAlt===void 0?0:t[this.iAlt],a=this.current;a?.lat===n&&a.lon===r&&a.alt===i?this.heldUntil[this.heldUntil.length-1]=e:(this.current={lat:n,lon:r,alt:i},this.found.push({tUs:e,lat:n/1e7,lon:r/1e7,altM:Number(i)/10}),this.heldUntil.push(e))}fixes(){return et(this.found,this.heldUntil)}hasFix(e){let t=this.iState===void 0?null:e[this.iState];return Number(e[this.iSat])>=Me&&(t==null||(t&Ne)!==0)}},Xe=class{index;samples=[];constructor(e){this.index=e}add(e,t){let n=Number(t[this.index])/100,r=this.samples.at(-1)?.tUs??-1/0;Number.isFinite(n)&&e-r>=V&&this.samples.push({tUs:e,altM:n})}},Ze=class{index;firstUs=null;takeoffUs=null;lastUs=0;lastUpUs=null;constructor(e){this.index=e}add(e,t){this.firstUs??=e,this.lastUs=e,Number(t[this.index])>He&&(this.takeoffUs??=e,this.lastUpUs=e)}idle(){return this.firstUs===null?null:this.takeoffUs===null||this.lastUpUs===null?{untilUs:this.lastUs,fromUs:this.firstUs}:{untilUs:this.takeoffUs===this.firstUs?null:this.takeoffUs,fromUs:this.lastUpUs===this.lastUs?null:this.lastUpUs}}};function Qe(e,t){let{firstUs:n,takeoffUs:r}=e;if(n===null||r===null||r-n<Ue)return null;let i=t.filter(e=>e.tUs>=r-Ue&&e.tUs<r).map(e=>e.altM);return i.length>=3&&Math.max(...i)-Math.min(...i)<=Ge?r:null}function $e(e,t){return e.map(({tUs:n})=>{let r=t!==null&&n>=t-Ie&&n<=t+Le?Ie:Fe,i=e.slice(U(e,n-r),U(e,n+r)).map(e=>e.altM).sort((e,t)=>e-t);return{tUs:n,altM:i[i.length>>1]}})}function et(e,t){let n=e.slice(1).map((t,n)=>t.tUs-e[n].tUs);n.sort((e,t)=>e-t);let r=Math.min(Math.max(n[n.length>>1]??0,5e4),B),i=[];return e.forEach((n,a)=>{i.push(n);let o=e[a+1],s=o&&t[a]>=o.tUs-r?o.tUs-r/2:t[a];if(!(s-n.tUs<B))for(let e=n.tUs+r;e<=s;e+=r)i.push({...n,tUs:e})}),i}function tt(e){return!!e&&e.length>=2&&e.some(t=>t.altM!==e[0].altM)}function nt(e,t,n=null,r=`baro`){if(e.length<2)return null;let i={lat:e[0].lat,lon:e[0].lon,altM:e[0].altM},a=new De(i.lat,i.lon,i.altM,0),o=(e,t,n)=>{let r=a.WGS_BS(e,t,n);return{n:r.x,u:r.y,e:r.z}},s=rt(e,o);if(s.length<2)return null;let c=r===`baro`&&tt(t),{samples:l,gapAfter:u}=it(s,c?dt(s,t):pt(s)),d=mt(l,s,n);return{altitudeSource:c?`baro`:`gps`,origin:i,samples:l,gapAfter:u,pinned:d,groundU:d===`none`?l[0].u:0,bounds:ot(l),box:st(s),toLocal:o,positionAt:ct(l,u)}}function rt(e,t){let n=[];for(let r of e){let e={...r,...t(r.lat,r.lon,r.altM)},i=n.at(-1),a=i?(e.tUs-i.tUs)/1e6:1;(!i||a>0&&Math.hypot(e.n-i.n,e.e-i.e)/a<=Pe)&&n.push(e)}return n}function it(e,t){let n=[],r=[],i=0;for(let a=1;a<=e.length;a++)a<e.length&&e[a].tUs-e[a-1].tUs<=ze||(at(e.slice(i,a),t,n),a<e.length&&r.push(n.length-1),i=a);let a=new Uint8Array(n.length);for(let e of r)a[e]=1;return{samples:n,gapAfter:a}}function at(e,t,n){let r=lt(e),i=e.at(-1).tUs,a=0;for(let o=e[0].tUs;;o=Math.min(o+Re,e[a+1].tUs)){for(;a<e.length-2&&e[a+1].tUs<=o;)a++;let{n:s,e:c}=ut(e,r,a,o);if(n.push({tUs:o,n:s,e:c,u:t(o)}),o===i)return}}function H(e){let t=1/0,n=-1/0;for(let r of e)t=Math.min(t,r),n=Math.max(n,r);return[t,n]}function ot(e){let[t,n]=H(e.map(e=>e.n)),[r,i]=H(e.map(e=>e.e)),[a,o]=H(e.map(e=>e.u));return{minN:t,maxN:n,minE:r,maxE:i,minU:a,maxU:o}}function st(e){let[t,n]=H(e.map(e=>e.lat)),[r,i]=H(e.map(e=>e.lon));return{minLat:t,maxLat:n,minLon:r,maxLon:i}}function ct(e,t){return n=>{if(n<e[0].tUs||n>e.at(-1).tUs)return null;let r=Math.max(0,U(e,n)-1),i=e[r],a=e[Math.min(r+1,e.length-1)];if(a===i||n===i.tUs)return{n:i.n,u:i.u,e:i.e};if(t[r])return null;let o=(n-i.tUs)/(a.tUs-i.tUs);return{n:i.n+(a.n-i.n)*o,u:i.u+(a.u-i.u)*o,e:i.e+(a.e-i.e)*o}}}function lt(e){let t=(t,n)=>{let r=Math.max(0,t-1),i=Math.min(e.length-1,t+1);return i>r?(e[i][n]-e[r][n])*1e6/(e[i].tUs-e[r].tUs):0};return{vn:e.map((e,n)=>t(n,`n`)),ve:e.map((e,n)=>t(n,`e`))}}function ut(e,t,n,r){let i=Math.min(n+1,e.length-1),a=(e[i].tUs-e[n].tUs)/1e6;if(a<=0)return{n:e[n].n,e:e[n].e};let o=(r-e[n].tUs)/1e6/a,s=o*o,c=s*o,l=2*c-3*s+1,u=c-2*s+o,d=-2*c+3*s,f=c-s;return{n:l*e[n].n+u*a*t.vn[n]+d*e[i].n+f*a*t.vn[i],e:l*e[n].e+u*a*t.ve[n]+d*e[i].e+f*a*t.ve[i]}}function dt(e,t){let n=t.map(e=>e.tUs),r=ft(t),i=e.map(e=>e.u-_t(n,r,e.tUs)).sort((e,t)=>e-t),a=i[i.length>>1];return e=>_t(n,r,e)+a}function ft(e){let t=3*Ve*1e6,n=0,r=0;return e.map(i=>{for(;e[n].tUs<i.tUs-t;)n++;for(;r<e.length&&e[r].tUs<=i.tUs+t;)r++;let a=0,o=0,s=0,c=0,l=0;for(let t=n;t<r;t++){let n=(e[t].tUs-i.tUs)/1e6,r=Math.exp(-.5*(n/Ve)**2);a+=r,o+=r*n,s+=r*n*n,c+=r*e[t].altM,l+=r*n*e[t].altM}let u=a*s-o*o;return u>1e-12?(c*s-l*o)/u:i.altM})}function pt(e){let t=e.map(e=>e.tUs),n=gt(t,e.map(e=>e.u),Be);return e=>_t(t,n,e)}function mt(e,t,n){let r=t[0],i=t.at(-1),a=n?.untilUs==null?null:ht(e,t,r,r.tUs,Math.min(n.untilUs,i.tUs));if(a===null)return`none`;let o=n?.fromUs==null?null:ht(e,t,i,Math.max(n.fromUs,r.tUs),i.tUs),s=Math.hypot(i.n-r.n,i.e-r.e)<=Ke;if(o===null||!s){for(let t of e)t.u-=a;return`start`}let c=e[0].tUs,l=e.at(-1).tUs-c||1;for(let t of e)t.u-=a+(o-a)*(t.tUs-c)/l;return`both`}function ht(e,t,n,r,i){let a=t.filter(e=>e.tUs>=r&&e.tUs<=i);if(a.length<3||a.at(-1).tUs-a[0].tUs<Ue||a.some(e=>Math.hypot(e.n-n.n,e.e-n.e)>We))return null;let o=1/0,s=-1/0,c=0,l=0;for(let t of e)t.tUs>=r&&t.tUs<=i&&(o=Math.min(o,t.u),s=Math.max(s,t.u),c+=t.u,l++);return s-o>Ge?null:c/l}function gt(e,t,n){let r=t.slice();for(let t=1;t<r.length;t++){let i=1-Math.exp(-(e[t]-e[t-1])/1e6/n);r[t]=r[t-1]+i*(r[t]-r[t-1])}for(let t=r.length-2;t>=0;t--){let i=1-Math.exp(-(e[t+1]-e[t])/1e6/n);r[t]=r[t+1]+i*(r[t]-r[t+1])}return r}function _t(e,t,n){if(n<=e[0])return t[0];if(n>=e.at(-1))return t.at(-1);let r=U(e,n)-1,i=(n-e[r])/(e[r+1]-e[r]);return t[r]+(t[r+1]-t[r])*i}var vt=25e4,yt=.98,bt=1;function xt(e,t){let n=new Float32Array(e.length),r=0;for(let i=0;i<e.length;i++)(i===e.length-1||t[i])&&(St(e,r,i,n),r=i+1);return n}function St(e,t,n,r){let i=t,a=t;for(let o=t;o<=n;o++){for(;e[o].tUs-e[i].tUs>vt;)i++;for(;a<n&&e[a+1].tUs-e[o].tUs<=vt;)a++;let t=(e[a].tUs-e[i].tUs)/1e6;r[o]=t>0?Math.hypot(e[a].n-e[i].n,e[a].e-e[i].e)/t:0}}function Ct(e){if(e.length===0)return bt;let t=Float32Array.from(e).sort();return Math.max(bt,t[Math.floor((t.length-1)*yt)])}function U(e,t){let n=0,r=e.length;for(;n<r;){let i=n+r>>1,a=e[i];(typeof a==`number`?a:a.tUs)<=t?n=i+1:r=i}return n}var wt=new j().setFromAxisAngle(new P(1,0,0),-Math.PI/2),Tt=wt.clone().invert(),Et=32767,Dt=2e4;function Ot(e,t,n){let r=e/Et,i=t/Et,a=n/Et,o=r*r+i*i+a*a,s=0;if(o<1)s=Math.sqrt(1-o);else{let e=Math.sqrt(o);r/=e,i/=e,a/=e}return new j(r,i,a,s)}function kt(e,t=new j){return t.copy(wt).multiply(e).multiply(Tt)}function At(e){let[t,n,r]=[0,1,2].map(t=>e.getMainFieldIndexByName(`imuQuaternion[${t}]`));if(t===void 0||n===void 0||r===void 0)return null;let i=[],a=[];for(let o of e.getChunksInTimeRange(e.getMinTime(),e.getMaxTime()))for(let e of o.frames){let o=a.length;o&&a[o-3]===e[t]&&a[o-2]===e[n]&&a[o-1]===e[r]||(i.push(e[1]),a.push(Number(e[t]),Number(e[n]),Number(e[r])))}if(!i.length)return null;let o=e=>kt(Ot(a[3*e],a[3*e+1],a[3*e+2]));return{at(e,t=new j){let n=0,r=i.length;for(;n<r;){let t=n+r>>1;i[t]<=e?n=t+1:r=t}let a=Math.max(0,n-1);if(a>=i.length-1||e<=i[0])return t.copy(o(a));let s=Math.max(i[a],i[a+1]-Dt),c=e<=s?0:(e-s)/(i[a+1]-s);return t.slerpQuaternions(o(a),o(a+1),c)}}}var jt=new _,Mt=new P,Nt=class extends ve{constructor(){super(),this.isLineSegmentsGeometry=!0,this.type=`LineSegmentsGeometry`,this.setIndex([0,2,1,2,3,1,2,4,3,4,5,3,4,6,5,6,7,5]),this.setAttribute(`position`,new S([-1,2,0,1,2,0,-1,1,0,1,1,0,-1,0,0,1,0,0,-1,-1,0,1,-1,0],3)),this.setAttribute(`uv`,new S([-1,2,1,2,-1,1,1,1,-1,-1,1,-1,-1,-2,1,-2],2))}applyMatrix4(e){let t=this.attributes.instanceStart,n=this.attributes.instanceEnd;return t!==void 0&&(t.applyMatrix4(e),n.applyMatrix4(e),t.needsUpdate=!0),this.boundingBox!==null&&this.computeBoundingBox(),this.boundingSphere!==null&&this.computeBoundingSphere(),this}setPositions(e){let t;e instanceof Float32Array?t=e:Array.isArray(e)&&(t=new Float32Array(e));let n=new C(t,6,1);return this.setAttribute(`instanceStart`,new k(n,3,0)),this.setAttribute(`instanceEnd`,new k(n,3,3)),this.instanceCount=this.attributes.instanceStart.count,this.computeBoundingBox(),this.computeBoundingSphere(),this}setColors(e){let t;e instanceof Float32Array?t=e:Array.isArray(e)&&(t=new Float32Array(e));let n=new C(t,6,1);return this.setAttribute(`instanceColorStart`,new k(n,3,0)),this.setAttribute(`instanceColorEnd`,new k(n,3,3)),this}fromWireframeGeometry(e){return this.setPositions(e.attributes.position.array),this}fromEdgesGeometry(e){return this.setPositions(e.attributes.position.array),this}fromMesh(e){return this.fromWireframeGeometry(new ge(e.geometry)),this}fromLineSegments(e){let t=e.geometry;return this.setPositions(t.attributes.position.array),this}computeBoundingBox(){this.boundingBox===null&&(this.boundingBox=new _);let e=this.attributes.instanceStart,t=this.attributes.instanceEnd;e!==void 0&&t!==void 0&&(this.boundingBox.setFromBufferAttribute(e),jt.setFromBufferAttribute(t),this.boundingBox.union(jt))}computeBoundingSphere(){this.boundingSphere===null&&(this.boundingSphere=new ye),this.boundingBox===null&&this.computeBoundingBox();let e=this.attributes.instanceStart,t=this.attributes.instanceEnd;if(e!==void 0&&t!==void 0){let n=this.boundingSphere.center;this.boundingBox.getCenter(n);let r=0;for(let i=0,a=e.count;i<a;i++)Mt.fromBufferAttribute(e,i),r=Math.max(r,n.distanceToSquared(Mt)),Mt.fromBufferAttribute(t,i),r=Math.max(r,n.distanceToSquared(Mt));this.boundingSphere.radius=Math.sqrt(r),isNaN(this.boundingSphere.radius)&&console.error(`THREE.LineSegmentsGeometry.computeBoundingSphere(): Computed radius is NaN. The instanced position data is likely to have NaN values.`,this)}}toJSON(){}};y.line={worldUnits:{value:1},linewidth:{value:1},resolution:{value:new T},dashOffset:{value:0},dashScale:{value:1},dashSize:{value:1},gapSize:{value:1}},b.line={uniforms:ce.merge([y.common,y.fog,y.line]),vertexShader:`
		#include <common>
		#include <color_pars_vertex>
		#include <fog_pars_vertex>
		#include <logdepthbuf_pars_vertex>
		#include <clipping_planes_pars_vertex>

		uniform float linewidth;
		uniform vec2 resolution;

		attribute vec3 instanceStart;
		attribute vec3 instanceEnd;

		attribute vec3 instanceColorStart;
		attribute vec3 instanceColorEnd;

		#ifdef WORLD_UNITS

			varying vec4 worldPos;
			varying vec3 worldStart;
			varying vec3 worldEnd;

			#ifdef USE_DASH

				varying vec2 vUv;

			#endif

		#else

			varying vec2 vUv;

		#endif

		#ifdef USE_DASH

			uniform float dashScale;
			attribute float instanceDistanceStart;
			attribute float instanceDistanceEnd;
			varying float vLineDistance;

		#endif

		float trimSegmentAlpha( const in vec4 start, const in vec4 end ) {

			// compute the interpolation factor needed to trim the segment so it terminates
			// between the camera plane and the near plane

			// conservative estimate of the near plane
			float a = projectionMatrix[ 2 ][ 2 ]; // 3nd entry in 3th column
			float b = projectionMatrix[ 3 ][ 2 ]; // 3nd entry in 4th column

			// we need different nearEstimate formula for reversed and default depth buffer
			// a is positive with a reversed depth buffer so it can be used for controlling the code flow
			float nearEstimate = ( a > 0.0 ) ? ( - b / ( a + 1.0 ) ) : ( - 0.5 * b / a );

			return ( nearEstimate - start.z ) / ( end.z - start.z );

		}

		void main() {

			#ifdef USE_COLOR

				vColor.xyz = ( position.y < 0.5 ) ? instanceColorStart : instanceColorEnd;

			#endif

			float aspect = resolution.x / resolution.y;

			// camera space
			vec4 start = modelViewMatrix * vec4( instanceStart, 1.0 );
			vec4 end = modelViewMatrix * vec4( instanceEnd, 1.0 );

			#ifdef USE_DASH

				float lineDistanceStart = dashScale * instanceDistanceStart;
				float lineDistanceEnd = dashScale * instanceDistanceEnd;

			#endif

			#ifdef WORLD_UNITS

				worldStart = start.xyz;
				worldEnd = end.xyz;

			#else

				vUv = uv;

			#endif

			// special case for perspective projection, and segments that terminate either in, or behind, the camera plane
			// clearly the gpu firmware has a way of addressing this issue when projecting into ndc space
			// but we need to perform ndc-space calculations in the shader, so we must address this issue directly
			// perhaps there is a more elegant solution -- WestLangley

			bool perspective = ( projectionMatrix[ 2 ][ 3 ] == - 1.0 ); // 4th entry in the 3rd column

			if ( perspective ) {

				if ( start.z < 0.0 && end.z >= 0.0 ) {

					float alpha = trimSegmentAlpha( start, end );
					end.xyz = mix( start.xyz, end.xyz, alpha );

					#ifdef USE_DASH

						lineDistanceEnd = mix( lineDistanceStart, lineDistanceEnd, alpha );

					#endif

				} else if ( end.z < 0.0 && start.z >= 0.0 ) {

					float alpha = trimSegmentAlpha( end, start );
					start.xyz = mix( end.xyz, start.xyz, alpha );

					#ifdef USE_DASH

						lineDistanceStart = mix( lineDistanceEnd, lineDistanceStart, alpha );

					#endif

				}

			}

			#ifdef USE_DASH

				vLineDistance = ( position.y < 0.5 ) ? lineDistanceStart : lineDistanceEnd;
				vUv = uv;

			#endif

			// clip space
			vec4 clipStart = projectionMatrix * start;
			vec4 clipEnd = projectionMatrix * end;

			// ndc space
			vec3 ndcStart = clipStart.xyz / clipStart.w;
			vec3 ndcEnd = clipEnd.xyz / clipEnd.w;

			// direction
			vec2 dir = ndcEnd.xy - ndcStart.xy;

			// account for clip-space aspect ratio
			dir.x *= aspect;
			dir = normalize( dir );

			#ifdef WORLD_UNITS

				vec3 worldDir = normalize( end.xyz - start.xyz );
				vec3 tmpFwd = normalize( mix( start.xyz, end.xyz, 0.5 ) );
				vec3 worldUp = normalize( cross( worldDir, tmpFwd ) );
				vec3 worldFwd = cross( worldDir, worldUp );
				worldPos = position.y < 0.5 ? start: end;

				// height offset
				float hw = linewidth * 0.5;
				worldPos.xyz += position.x < 0.0 ? hw * worldUp : - hw * worldUp;

				// don't extend the line if we're rendering dashes because we
				// won't be rendering the endcaps
				#ifndef USE_DASH

					// cap extension
					worldPos.xyz += position.y < 0.5 ? - hw * worldDir : hw * worldDir;

					// add width to the box
					worldPos.xyz += worldFwd * hw;

					// endcaps
					if ( position.y > 1.0 || position.y < 0.0 ) {

						worldPos.xyz -= worldFwd * 2.0 * hw;

					}

				#endif

				// project the worldpos
				vec4 clip = projectionMatrix * worldPos;

				// shift the depth of the projected points so the line
				// segments overlap neatly
				vec3 clipPose = ( position.y < 0.5 ) ? ndcStart : ndcEnd;
				clip.z = clipPose.z * clip.w;

			#else

				vec2 offset = vec2( dir.y, - dir.x );
				// undo aspect ratio adjustment
				dir.x /= aspect;
				offset.x /= aspect;

				// sign flip
				if ( position.x < 0.0 ) offset *= - 1.0;

				// endcaps
				if ( position.y < 0.0 ) {

					offset += - dir;

				} else if ( position.y > 1.0 ) {

					offset += dir;

				}

				// adjust for linewidth
				offset *= linewidth;

				// adjust for clip-space to screen-space conversion // maybe resolution should be based on viewport ...
				offset /= resolution.y;

				// select end
				vec4 clip = ( position.y < 0.5 ) ? clipStart : clipEnd;

				// back to clip space
				offset *= clip.w;

				clip.xy += offset;

			#endif

			gl_Position = clip;

			vec4 mvPosition = ( position.y < 0.5 ) ? start : end; // this is an approximation

			#include <logdepthbuf_vertex>
			#include <clipping_planes_vertex>
			#include <fog_vertex>

		}
		`,fragmentShader:`
		uniform vec3 diffuse;
		uniform float opacity;
		uniform float linewidth;

		#ifdef USE_DASH

			uniform float dashOffset;
			uniform float dashSize;
			uniform float gapSize;

		#endif

		varying float vLineDistance;

		#ifdef WORLD_UNITS

			varying vec4 worldPos;
			varying vec3 worldStart;
			varying vec3 worldEnd;

			#ifdef USE_DASH

				varying vec2 vUv;

			#endif

		#else

			varying vec2 vUv;

		#endif

		#include <common>
		#include <color_pars_fragment>
		#include <fog_pars_fragment>
		#include <logdepthbuf_pars_fragment>
		#include <clipping_planes_pars_fragment>

		vec2 closestLineToLine(vec3 p1, vec3 p2, vec3 p3, vec3 p4) {

			float mua;
			float mub;

			vec3 p13 = p1 - p3;
			vec3 p43 = p4 - p3;

			vec3 p21 = p2 - p1;

			float d1343 = dot( p13, p43 );
			float d4321 = dot( p43, p21 );
			float d1321 = dot( p13, p21 );
			float d4343 = dot( p43, p43 );
			float d2121 = dot( p21, p21 );

			float denom = d2121 * d4343 - d4321 * d4321;

			float numer = d1343 * d4321 - d1321 * d4343;

			mua = numer / denom;
			mua = clamp( mua, 0.0, 1.0 );
			mub = ( d1343 + d4321 * ( mua ) ) / d4343;
			mub = clamp( mub, 0.0, 1.0 );

			return vec2( mua, mub );

		}

		void main() {

			float alpha = opacity;
			vec4 diffuseColor = vec4( diffuse, alpha );

			#include <clipping_planes_fragment>

			#ifdef USE_DASH

				if ( vUv.y < - 1.0 || vUv.y > 1.0 ) discard; // discard endcaps

				if ( mod( vLineDistance + dashOffset, dashSize + gapSize ) > dashSize ) discard; // todo - FIX

			#endif

			#ifdef WORLD_UNITS

				// Find the closest points on the view ray and the line segment
				vec3 rayEnd = normalize( worldPos.xyz ) * 1e5;
				vec3 lineDir = worldEnd - worldStart;
				vec2 params = closestLineToLine( worldStart, worldEnd, vec3( 0.0, 0.0, 0.0 ), rayEnd );

				vec3 p1 = worldStart + lineDir * params.x;
				vec3 p2 = rayEnd * params.y;
				vec3 delta = p1 - p2;
				float len = length( delta );
				float norm = len / linewidth;

				#ifndef USE_DASH

					#ifdef USE_ALPHA_TO_COVERAGE

						float dnorm = fwidth( norm );
						alpha = 1.0 - smoothstep( 0.5 - dnorm, 0.5 + dnorm, norm );

					#else

						if ( norm > 0.5 ) {

							discard;

						}

					#endif

				#endif

			#else

				#ifdef USE_ALPHA_TO_COVERAGE

					// artifacts appear on some hardware if a derivative is taken within a conditional
					float a = vUv.x;
					float b = ( vUv.y > 0.0 ) ? vUv.y - 1.0 : vUv.y + 1.0;
					float len2 = a * a + b * b;
					float dlen = fwidth( len2 );

					if ( abs( vUv.y ) > 1.0 ) {

						alpha = 1.0 - smoothstep( 1.0 - dlen, 1.0 + dlen, len2 );

					}

				#else

					if ( abs( vUv.y ) > 1.0 ) {

						float a = vUv.x;
						float b = ( vUv.y > 0.0 ) ? vUv.y - 1.0 : vUv.y + 1.0;
						float len2 = a * a + b * b;

						if ( len2 > 1.0 ) discard;

					}

				#endif

			#endif

			#include <logdepthbuf_fragment>
			#include <color_fragment>

			gl_FragColor = vec4( diffuseColor.rgb, alpha );

			#include <tonemapping_fragment>
			#include <colorspace_fragment>
			#include <fog_fragment>
			#include <premultiplied_alpha_fragment>

		}
		`};var Pt=class extends he{constructor(e){super({type:`LineMaterial`,uniforms:ce.clone(b.line.uniforms),vertexShader:b.line.vertexShader,fragmentShader:b.line.fragmentShader,clipping:!0}),this.isLineMaterial=!0,this.setValues(e)}get color(){return this.uniforms.diffuse.value}set color(e){this.uniforms.diffuse.value=e}get worldUnits(){return`WORLD_UNITS`in this.defines}set worldUnits(e){e===!0!==this.worldUnits&&(this.needsUpdate=!0),e===!0?this.defines.WORLD_UNITS=``:delete this.defines.WORLD_UNITS}get linewidth(){return this.uniforms.linewidth.value}set linewidth(e){this.uniforms.linewidth&&(this.uniforms.linewidth.value=e)}get dashed(){return`USE_DASH`in this.defines}set dashed(e){e===!0!==this.dashed&&(this.needsUpdate=!0),e===!0?this.defines.USE_DASH=``:delete this.defines.USE_DASH}get dashScale(){return this.uniforms.dashScale.value}set dashScale(e){this.uniforms.dashScale.value=e}get dashSize(){return this.uniforms.dashSize.value}set dashSize(e){this.uniforms.dashSize.value=e}get dashOffset(){return this.uniforms.dashOffset.value}set dashOffset(e){this.uniforms.dashOffset.value=e}get gapSize(){return this.uniforms.gapSize.value}set gapSize(e){this.uniforms.gapSize.value=e}get opacity(){return this.uniforms.opacity.value}set opacity(e){this.uniforms&&(this.uniforms.opacity.value=e)}get resolution(){return this.uniforms.resolution.value}set resolution(e){this.uniforms.resolution.value.copy(e)}get alphaToCoverage(){return`USE_ALPHA_TO_COVERAGE`in this.defines}set alphaToCoverage(e){this.defines&&(e===!0!==this.alphaToCoverage&&(this.needsUpdate=!0),e===!0?this.defines.USE_ALPHA_TO_COVERAGE=``:delete this.defines.USE_ALPHA_TO_COVERAGE)}},Ft=new v,It=new P,Lt=new P,W=new v,G=new v,K=new v,Rt=new P,zt=new L,q=new pe,Bt=new P,Vt=new _,Ht=new ye,J=new v,Y,X;function Ut(e,t,n){return J.set(0,0,-t,1).applyMatrix4(e.projectionMatrix),J.multiplyScalar(1/J.w),J.x=X/n.width,J.y=X/n.height,J.applyMatrix4(e.projectionMatrixInverse),J.multiplyScalar(1/J.w),Math.abs(Math.max(J.x,J.y))}function Wt(e,t){let n=e.matrixWorld,r=e.geometry,i=r.attributes.instanceStart,a=r.attributes.instanceEnd,o=Math.min(r.instanceCount,i.count);for(let r=0,s=o;r<s;r++){q.start.fromBufferAttribute(i,r),q.end.fromBufferAttribute(a,r),q.applyMatrix4(n);let o=new P,s=new P;Y.distanceSqToSegment(q.start,q.end,s,o),s.distanceTo(o)<X*.5&&t.push({point:s,pointOnLine:o,distance:Y.origin.distanceTo(s),object:e,face:null,faceIndex:r,uv:null,uv1:null})}}function Gt(e,t,n){let r=t.projectionMatrix,i=e.material.resolution,a=e.matrixWorld,o=e.geometry,s=o.attributes.instanceStart,c=o.attributes.instanceEnd,l=Math.min(o.instanceCount,s.count),u=-t.near;Y.at(1,K),K.w=1,K.applyMatrix4(t.matrixWorldInverse),K.applyMatrix4(r),K.multiplyScalar(1/K.w),K.x*=i.x/2,K.y*=i.y/2,K.z=0,Rt.copy(K),zt.multiplyMatrices(t.matrixWorldInverse,a);for(let t=0,o=l;t<o;t++){if(W.fromBufferAttribute(s,t),G.fromBufferAttribute(c,t),W.w=1,G.w=1,W.applyMatrix4(zt),G.applyMatrix4(zt),W.z>u&&G.z>u)continue;if(W.z>u){let e=W.z-G.z,t=(W.z-u)/e;W.lerp(G,t)}else if(G.z>u){let e=G.z-W.z,t=(G.z-u)/e;G.lerp(W,t)}W.applyMatrix4(r),G.applyMatrix4(r),W.multiplyScalar(1/W.w),G.multiplyScalar(1/G.w),W.x*=i.x/2,W.y*=i.y/2,G.x*=i.x/2,G.y*=i.y/2,q.start.copy(W),q.start.z=0,q.end.copy(G),q.end.z=0;let o=q.closestPointToPointParameter(Rt,!0);q.at(o,Bt);let l=I.lerp(W.z,G.z,o),d=l>=-1&&l<=1,f=Rt.distanceTo(Bt)<X*.5;if(d&&f){q.start.fromBufferAttribute(s,t),q.end.fromBufferAttribute(c,t),q.start.applyMatrix4(a),q.end.applyMatrix4(a);let r=new P,i=new P;Y.distanceSqToSegment(q.start,q.end,i,r),n.push({point:i,pointOnLine:r,distance:Y.origin.distanceTo(i),object:e,face:null,faceIndex:t,uv:null,uv1:null})}}}var Kt=class extends N{constructor(e=new Nt,t=new Pt({color:Math.random()*16777215})){super(e,t),this.isLineSegments2=!0,this.type=`LineSegments2`}computeLineDistances(){let e=this.geometry,t=e.attributes.instanceStart,n=e.attributes.instanceEnd,r=new Float32Array(2*t.count);for(let e=0,i=0,a=t.count;e<a;e++,i+=2)It.fromBufferAttribute(t,e),Lt.fromBufferAttribute(n,e),r[i]=i===0?0:r[i-1],r[i+1]=r[i]+It.distanceTo(Lt);let i=new C(r,2,1);return e.setAttribute(`instanceDistanceStart`,new k(i,1,0)),e.setAttribute(`instanceDistanceEnd`,new k(i,1,1)),this}raycast(e,t){let n=this.material.worldUnits,r=e.camera;if(r===null&&!n&&console.error(`LineSegments2: "Raycaster.camera" needs to be set in order to raycast against LineSegments2 while worldUnits is set to false.`),n===!1&&(this.material.resolution.x===0||this.material.resolution.y===0))return;let i=e.params.Line2===void 0?0:e.params.Line2.threshold||0;Y=e.ray;let a=this.matrixWorld,o=this.geometry,s=this.material;X=s.linewidth+i,o.boundingSphere===null&&o.computeBoundingSphere(),Ht.copy(o.boundingSphere).applyMatrix4(a);let c;if(c=n?X*.5:Ut(r,Math.max(r.near,Ht.distanceToPoint(Y.origin)),s.resolution),Ht.radius+=c,Y.intersectsSphere(Ht)===!1)return;o.boundingBox===null&&o.computeBoundingBox(),Vt.copy(o.boundingBox).applyMatrix4(a);let l;l=n?X*.5:Ut(r,Math.max(r.near,Vt.distanceToPoint(Y.origin)),s.resolution),Vt.expandByScalar(l),Y.intersectsBox(Vt)!==!1&&(n?Wt(this,t):Gt(this,r,t))}onBeforeRender(e){let t=this.material.uniforms;t&&t.resolution&&(e.getViewport(Ft),this.material.uniforms.resolution.value.set(Ft.z,Ft.w))}},qt=.35,Jt=12,Yt={map:{url:`https://tile.openstreetmap.org/{z}/{x}/{y}.png`,maxZoom:19,attribution:`© OpenStreetMap contributors`},satellite:{url:`https://mt1.google.com/vt/lyrs=s&x={x}&y={y}&z={z}`,maxZoom:20,attribution:`Imagery © Google`}};function Xt(e,t,n){let r=2**n,i=t*Math.PI/180;return{x:(e+180)/360*r,y:(1-Math.log(Math.tan(i)+1/Math.cos(i))/Math.PI)/2*r}}function Zt(e,t,n){let r=2**n;return{lon:e/r*360-180,lat:Math.atan(Math.sinh(Math.PI*(1-2*t/r)))*180/Math.PI}}function Qt(e,t){let n=Xt(e.minLon,e.maxLat,t),r=Xt(e.maxLon,e.minLat,t);return{x0:Math.floor(n.x),x1:Math.floor(r.x),y0:Math.floor(n.y),y1:Math.floor(r.y)}}function $t(e){let t=Math.cos((e.minLat+e.maxLat)/2*Math.PI/180),n=Math.max(e.maxLat-e.minLat,(e.maxLon-e.minLon)*t)*.2,r=n/t;return{minLat:e.minLat-n,maxLat:e.maxLat+n,minLon:e.minLon-r,maxLon:e.maxLon+r}}function en(e,t=19){let n=$t(e);for(let e=t;e>Jt;e--){let t=Qt(n,e);if((t.x1-t.x0+1)*(t.y1-t.y0+1)<=64)return e}return Jt}var tn=32;function nn(e,t,n,r,i,a){let o=[],s=[],c=[];for(let c=0;c<=r;c++)for(let l=0;l<=r;l++){let{lon:u,lat:d}=Zt(e+l/r,t+c/r,n),{n:f,e:p}=i(d,u);o.push(f,a(d,u),p),s.push(l/r,1-c/r)}let l=r+1;for(let e=0;e<r;e++)for(let t=0;t<r;t++){let n=e*l+t,r=n+1,i=n+l,a=i+1;c.push(n,i,r,r,i,a)}let u=new le;return u.setAttribute(`position`,new S(o,3)),u.setAttribute(`uv`,new S(s,2)),u.setIndex(c),u}function rn(e){let{box:t,source:n,groundU:r,toLocal:i,onTileLoaded:a}=e,o=en(t,n.maxZoom),s=Qt($t(t),o),c=new D,l=new fe().setCrossOrigin(`anonymous`),u=[],d=[],f=!1,p=(e,t,n)=>n?nn(e,t,o,tn,i,n):nn(e,t,o,1,i,()=>r);for(let t=s.x0;t<=s.x1;t++)for(let r=s.y0;r<=s.y1;r++){let i=new me,s=new N(p(t,r,e.surface),i);s.renderOrder=10,s.visible=!1,c.add(s),d.push({mesh:s,x:t,y:r});let ee=n.url.replace(`{z}`,String(o)).replace(`{x}`,String(t)).replace(`{y}`,String(r));l.load(ee,e=>{f?e.dispose():(e.colorSpace=F,u.push(e),i.map=e,i.needsUpdate=!0,s.visible=!0,a())})}return{group:c,setTranslucent(e){for(let t of c.children){let n=t.material;n.transparent=e,n.opacity=e?qt:1,n.depthWrite=!e,n.needsUpdate=!0}},setSurface(e){for(let{mesh:t,x:n,y:r}of d)t.geometry.dispose(),t.geometry=p(n,r,e)},dispose(){f=!0,c.traverse(e=>{e instanceof N&&(e.geometry.dispose(),e.material.dispose())});for(let e of u)e.dispose()}}}var an={url:`https://s3.amazonaws.com/elevation-tiles-prod/terrarium/{z}/{x}/{y}.png`,maxZoom:15,attribution:`Terrain: Mapzen, USGS, Copernicus and others`,attributionUrl:`https://github.com/tilezen/joerd/blob/master/docs/attribution.md`},Z=256;function on(e){let t=new Float32Array(e.length/4);for(let n=0;n<t.length;n++){let r=e[n*4]*256+e[n*4+1]+e[n*4+2]/256-32768;t[n]=Math.max(0,r)}return t}var sn=class{zoom;tiles;constructor(e,t){this.zoom=e,this.tiles=t}get tileCount(){return this.tiles.size}elevationAt(e,t){let n=Xt(t,e,this.zoom),r=n.x*Z-.5,i=n.y*Z-.5,a=Math.floor(r),o=Math.floor(i),s=r-a,c=i-o,l=0,u=0;for(let[e,t,n]of[[0,0,(1-s)*(1-c)],[1,0,s*(1-c)],[0,1,(1-s)*c],[1,1,s*c]]){let r=this.pixel(a+e,o+t);r!==null&&n>0&&(l+=r*n,u+=n)}return u>0?l/u:this.pixel(Math.round(r),Math.round(i))}pixel(e,t){let n=Math.floor(e/Z),r=Math.floor(t/Z),i=this.tiles.get(`${n},${r}`);return i?i[(t-r*Z)*Z+(e-n*Z)]:null}},cn=async(e,t)=>{let n=await fetch(e,{signal:t});if(!n.ok)throw Error(`HTTP ${n.status}`);let r=await createImageBitmap(await n.blob()),i=document.createElement(`canvas`);i.width=r.width,i.height=r.height;let a=i.getContext(`2d`,{willReadFrequently:!0});if(!a)throw Error(`No 2D canvas`);return a.drawImage(r,0,0),r.close(),on(a.getImageData(0,0,i.width,i.height).data)};async function ln(e,t,n=cn){let r=en(e,an.maxZoom),i=Qt($t(e),r),a=new Map,o=[];for(let e=i.x0;e<=i.x1;e++)for(let s=i.y0;s<=i.y1;s++){let i=an.url.replace(`{z}`,String(r)).replace(`{x}`,String(e)).replace(`{y}`,String(s));o.push(n(i,t).then(t=>{t.length===Z*Z&&a.set(`${e},${s}`,t)},()=>{}))}return await Promise.all(o),t.throwIfAborted(),new sn(r,a)}var un=6378137,dn=.0066943799901413165;function fn(e,t,n,r){let i=e.lat*Math.PI/180,a=1-dn*Math.sin(i)**2,o=180/Math.PI/(un*.9933056200098587/a**1.5),s=180/Math.PI/(un/Math.sqrt(a)*Math.cos(i)),c=e.lat+t*o,l=e.lon+n*s;if(r)for(let e=0;e<2;e++){let e=r(c,l);c+=(t-e.n)*o,l+=(n-e.e)*s}return{lat:c,lon:l}}var pn=2e6,mn=.12,hn=10,gn=new _,_n=.15,vn=`./resources/models/quad_x.gltf`,yn=1/8,bn=-Math.PI/2,Q=ke.map(({color:e})=>new x(e.slice(0,7)));function xn(e,t){let n=Math.min(1,Math.max(0,e))*(Q.length-1),r=Math.min(Q.length-2,Math.floor(n));return t.copy(Q[r]).lerp(Q[r+1],n-r)}var Sn=class{canvas;renderer;scene=new M;camera=new A(50,1,.5,2e4);controls;drone=new D;marker=new N(new be(_n,16,12),new me({color:Q.at(-1)}));model=null;hasAttitude=!1;trackObjects=new D;track=null;traveled=null;path=[];coloring=`altitude`;speeds=new Float32Array;speedMax=1;timeUs=0;segmentsBefore=new Uint32Array;ground=null;grid=null;curtain=null;terrainEnabled=!1;terrain=null;terrainLoad=null;onTerrainState=null;belowMap=!1;groundSource=`map`;follow=!1;renderFrame=null;active=!0;disposed=!1;constructor(e){this.canvas=e,this.renderer=new w({canvas:e,antialias:!0,alpha:!0}),this.renderer.setPixelRatio(Math.min(window.devicePixelRatio||1,2)),this.renderer.setClearColor(0,0),this.controls=new R(this.camera,e),this.controls.maxPolarAngle=Math.PI*.49,this.controls.addEventListener(`change`,()=>this.requestRender());let t=new xe(16777215,1.5);t.position.set(1,3,2),this.scene.add(new _e(16777215,1),t),this.drone.visible=!1,this.drone.add(this.marker),this.scene.add(this.trackObjects,this.drone),new de().load(vn,e=>{let t=e.scene;this.disposed?t.traverse($):(t.scale.setScalar(yn),t.rotation.y=bn,this.model=t,this.drone.add(t),this.showDroneShape(),this.requestRender())})}setTrack(e){this.showTrack(e,!1)}replaceTrack(e){this.showTrack(e,!0)}showTrack(e,t){let n=t?this.terrain:null;if(this.clearTrack(),this.track=e,!e){this.requestRender();return}let{samples:r,gapAfter:i,groundU:a}=e;this.speeds=xt(r,i),this.speedMax=Ct(this.speeds),this.buildPath();let{minN:o,maxN:s,minE:c,maxE:l}=e.bounds,u=Math.max(s-o,l-c,50),d=new E(u*1.6,16);d.material.transparent=!0,d.material.opacity=.2,d.material.depthWrite=!1,d.position.set((o+s)/2,a-.05,(c+l)/2),this.grid=d,this.trackObjects.add(d),this.terrain=n,d.visible=!this.terrainShown,this.buildCurtain(),this.buildGround(),t||this.frameTrack(),this.terrainEnabled&&!this.terrain&&this.loadTerrain(),this.setTime(r[0].tUs,null)}setColoring(e){this.coloring=e;let t=this.track;t&&(this.buildPath(),this.buildCurtain(),this.traveled.instanceCount=this.segmentsBefore[U(t.samples,this.timeUs)],this.requestRender())}get colorScale(){let e=this.track;return this.coloring===`speed`||!e?{coloring:this.coloring,max:this.speedMax}:{coloring:`altitude`,max:Math.max(1,e.bounds.maxU-e.groundU)}}setTerrain(e){this.terrainEnabled=e,e&&this.track&&!this.terrain&&!this.terrainLoad?this.loadTerrain():this.onTerrainState?.(this.terrainState()),this.applyTerrain()}terrainState(){return this.terrainShown?`ready`:this.terrainEnabled&&this.terrainLoad?`loading`:`off`}surfaceU(e,t){let n=this.track;if(!n)return 0;let r=this.surface();if(!r)return n.groundU;let{lat:i,lon:a}=fn(n.origin,e,t,(e,t)=>n.toLocal(e,t,n.origin.altM));return r(i,a)}get terrainShown(){return this.terrainEnabled&&this.terrain!==null}setGroundSource(e){this.groundSource=e,this.buildGround(),this.requestRender()}setTime(e,t){let n=this.track;if(!this.active||!n||!this.traveled)return null;this.timeUs=e,this.traveled.instanceCount=this.segmentsBefore[U(n.samples,e)];let r=n.positionAt(e);if(this.drone.visible=!!r,r&&(this.drone.position.set(r.n,r.u,r.e),t&&this.drone.quaternion.copy(t),this.hasAttitude=!!t,this.showDroneShape(),this.follow)){let e=this.drone.position.clone().sub(this.controls.target);this.controls.target.add(e),this.camera.position.add(e),this.controls.update()}return this.requestRender(),r}setFollow(e){this.follow=e}pickTime(e,t){let n=this.track;if(!n)return null;let r=this.canvas.getBoundingClientRect(),i=new P,a=null,o=hn;this.camera.updateMatrixWorld();for(let s of n.samples){if(i.set(s.n,s.u,s.e).project(this.camera),i.z>1)continue;let n=r.left+(i.x+1)/2*r.width,c=r.top+(1-i.y)/2*r.height,l=Math.hypot(n-e,c-t);l<o&&(o=l,a=s.tUs)}return a}resize(e,t){this.disposed||!this.active||e<=0||t<=0||(this.renderer.setSize(e,t,!1),this.camera.aspect=e/t,this.camera.updateProjectionMatrix(),this.requestRender())}dispose(){this.disposed=!0,this.cancelTerrainLoad(),this.cancelRender(),this.clearTrack(),this.controls.dispose(),this.drone.traverse($),this.renderer.dispose(),this.renderer.forceContextLoss()}setActive(e){this.active=e,e?this.requestRender():this.cancelRender()}showDroneShape(){let e=this.hasAttitude&&this.model!==null;this.marker.visible=!e,this.model&&(this.model.visible=e)}disposeGround(){this.ground?.dispose(),this.ground?.group.removeFromParent(),this.ground=null}buildGround(){this.disposeGround();let e=this.track;e&&this.groundSource!==`none`&&(this.ground=rn({box:e.box,source:Yt[this.groundSource],groundU:e.groundU,toLocal:(t,n)=>e.toLocal(t,n,e.origin.altM),onTileLoaded:()=>this.requestRender(),surface:this.surface()}),this.ground.setTranslucent(this.belowMap),this.scene.add(this.ground.group))}surface(){let e=this.track,t=this.terrain;if(!e||!t||!this.terrainEnabled)return null;let{model:n,originM:r}=t;return(t,i)=>e.groundU+(n.elevationAt(t,i)??r)-r}loadTerrain(){let e=this.track;if(!e)return;this.cancelTerrainLoad();let t=new AbortController;this.terrainLoad=t,this.onTerrainState?.(`loading`),ln(e.box,t.signal).then(n=>{if(t.signal.aborted||this.track!==e)return;this.terrainLoad=null;let r=n.elevationAt(e.origin.lat,e.origin.lon);r===null?this.onTerrainState?.(this.terrainEnabled?`failed`:`off`):(this.terrain={model:n,originM:r},this.onTerrainState?.(this.terrainEnabled?`ready`:`off`),this.applyTerrain())},()=>{!t.signal.aborted&&this.track===e&&(this.terrainLoad=null,this.onTerrainState?.(this.terrainEnabled?`failed`:`off`))})}cancelTerrainLoad(){this.terrainLoad?.abort(),this.terrainLoad=null}applyTerrain(){this.ground?.setSurface(this.surface()),this.buildCurtain(),this.grid&&(this.grid.visible=!this.terrainShown),this.requestRender()}sampleColor(e,t){let n=this.track;if(this.coloring===`speed`)return xn(this.speeds[e]/this.speedMax,t);let r=Math.max(1,n.bounds.maxU-n.groundU);return xn((n.samples[e].u-n.groundU)/r,t)}buildPath(){for(let e of this.path)$(e),e.removeFromParent();this.path=[],this.traveled=null;let e=this.track;if(!e)return;let{samples:t,gapAfter:n}=e,r=[],i=[],a=new x;this.segmentsBefore=new Uint32Array(t.length+1);let o=0;for(let e=0;e<t.length;e++)if(this.segmentsBefore[e]=o,!(e===t.length-1||n[e])){for(let n of[e,e+1]){let e=t[n];r.push(e.n,e.u,e.e),this.sampleColor(n,a),i.push(a.r,a.g,a.b)}o++}this.segmentsBefore[t.length]=o;let s=new Nt().setPositions(r).setColors(i);this.traveled=new Nt().setPositions(r).setColors(i),this.path=[new Kt(s,new Pt({linewidth:2,vertexColors:!0,transparent:!0,opacity:.35})),new Kt(this.traveled,new Pt({linewidth:4,vertexColors:!0}))],this.trackObjects.add(...this.path)}buildCurtain(){this.curtain&&=($(this.curtain),this.curtain.removeFromParent(),null);let e=this.track;if(!e)return;let{samples:t}=e,n=new x,r=[],i=[],a=-1/0;for(let e=0;e<t.length;e++){let o=t[e];o.tUs<a||(a=o.tUs+pn,this.sampleColor(e,n),r.push(o.n,o.u,o.e,o.n,this.surfaceU(o.n,o.e),o.e),i.push(n.r,n.g,n.b,n.r,n.g,n.b))}let o=new le;o.setAttribute(`position`,new S(r,3)),o.setAttribute(`color`,new S(i,3)),this.curtain=new se(o,new ue({vertexColors:!0,transparent:!0,opacity:.25})),this.trackObjects.add(this.curtain)}updateBelowMap(){if(!this.track||!this.drone.visible){this.setBelowMap(!1);return}this.drone.updateWorldMatrix(!1,!0);let e=this.surfaceU(this.drone.position.x,this.drone.position.z);this.setBelowMap(gn.setFromObject(this.model?.visible?this.model:this.marker).min.y<e)}setBelowMap(e){e!==this.belowMap&&(this.belowMap=e,this.ground?.setTranslucent(e))}frameTrack(){let{minN:e,maxN:t,minE:n,maxE:r,minU:i,maxU:a}=this.track.bounds,o=Math.min(i,this.track.groundU),s=Math.max(a,this.track.groundU),c=new P((e+t)/2,(s+o)/2,(n+r)/2),l=Math.max(t-e,r-n,s-o,50)*1.5;this.controls.target.copy(c),this.camera.position.copy(c).add(new P(-.8*l,.6*l,-.3*l)),this.camera.far=Math.max(2e4,l*20),this.camera.updateProjectionMatrix(),this.controls.update()}clearTrack(){this.cancelTerrainLoad(),this.terrain=null,this.trackObjects.traverse($),this.trackObjects.clear(),this.grid=null,this.curtain=null,this.path=[],this.disposeGround(),this.traveled=null,this.track=null,this.belowMap=!1,this.drone.visible=!1}cancelRender(){this.renderFrame!==null&&(cancelAnimationFrame(this.renderFrame),this.renderFrame=null)}requestRender(){this.renderFrame===null&&!this.disposed&&this.active&&(this.renderFrame=requestAnimationFrame(()=>{this.renderFrame=null,!this.disposed&&(this.drone.scale.setScalar(this.camera.position.distanceTo(this.drone.position)*mn),this.updateBelowMap(),this.renderer.render(this.scene,this.camera))}))}};function $(e){if(e instanceof N||e instanceof O){e.geometry.dispose();let t=Array.isArray(e.material)?e.material:[e.material];for(let e of t)e.dispose()}}var Cn={key:0,class:`absolute inset-0 flex items-center justify-center text-sm text-(--text-secondary)`},wn={class:`absolute top-1 left-1 flex items-center gap-1 rounded bg-(--surface-100)/80 px-1.5 py-0.5 text-[10px] tabular-nums`,"data-testid":`flight3d-legend`},Tn=[`title`],En={key:0,class:`absolute right-6 bottom-0.5 text-[10px] opacity-70`},Dn=[`href`],On=220,kn=160,An=u({__name:`Flight3DPanel`,setup(u){let se=Ae(),_=Ce(),v=je(),{userSettings:y}=v,ce=e(null),b=e(null),x=ie(null),S=e(!1),C=e(`map`),le=[{label:`Map`,value:`map`},{label:`Satellite`,value:`satellite`},{label:`None`,value:`none`}],w=e(`altitude`),T=e(`baro`),ue=e(!1),de=e(``),fe=`linear-gradient(90deg, ${ke.map(({color:e})=>e.slice(0,7)).join(`, `)})`,E=e(!1),D=e(`off`),O=p(()=>D.value===`ready`),k=e({left:0,top:0,width:0,height:0}),pe=e(``),me=e(`No GPS data in this log`),A=null,j=null,he=null,M=null,N={},ge=null,_e=null,P={width:0,height:0},F=null,I=null,ve=p(()=>({left:`${k.value.left}px`,top:`${k.value.top}px`,width:`${k.value.width}px`,height:`${k.value.height}px`})),L=p(()=>C.value===`none`?``:Yt[C.value].attribution),ye=p(()=>{switch(D.value){case`loading`:return`Loading terrain…`;case`failed`:return`No terrain data for this area`;default:return E.value?`Hide terrain`:`Show terrain`}}),be=p(()=>{let e=x.value?.pinned===`none`?`the first position`:`takeoff`,t=x.value?.altitudeSource===`baro`?`barometer, aligned to GPS`:`GPS`;return O.value?`Altitude (${t}) relative to ${e}; AGL above terrain data, which is coarser than the real ground`:`Altitude (${t}) relative to ${e}; map is a flat reference, not terrain`}),xe=p(()=>T.value===`gps`?`Altitude from GPS; switch to the barometer`:`Altitude from the barometer; switch to GPS (for a barometer upset by punch-outs)`);function R(e){let t=Math.min(Math.max(e.width,On),P.width),n=Math.min(Math.max(e.height,kn),P.height);return{width:t,height:n,left:Math.min(Math.max(e.left,0),P.width-t),top:Math.min(Math.max(e.top,0),P.height-n)}}function Ee(e,t){P={width:e,height:t};let n=y.flight3d,r=e=>Number.parseFloat(e)/100;k.value=R({left:e*r(n.left),top:t*r(n.top),width:e*r(n.width),height:t*r(n.height)})}function De(e,t){e.button===0&&(e.preventDefault(),F={mode:t,x:e.clientX,y:e.clientY,start:{...k.value}},window.addEventListener(`pointermove`,Me),window.addEventListener(`pointerup`,Ne,{once:!0}))}function Me(e){if(!F)return;let t=e.clientX-F.x,n=e.clientY-F.y,{start:r}=F;k.value=F.mode===`move`?R({...r,left:r.left+t,top:r.top+n}):R({...r,width:r.width+t,height:r.height+n})}function Ne(){if(window.removeEventListener(`pointermove`,Me),F=null,!P.width||!P.height)return;let e=(e,t)=>`${(e/t*100).toFixed(2)}%`;v.saveSetting(`flight3d`,{left:e(k.value.left,P.width),top:e(k.value.top,P.height),width:e(k.value.width,P.width),height:e(k.value.height,P.height)})}function B(e){j=e;let t=e?.getLogIndex()??-1;e&&ge?.log===e&&ge.index===t||(ge=e?{log:e,index:t}:null,M=e?qe(e):null,ue.value=tt(M?.baro??null),x.value=Pe(),me.value=e?.getMainFieldIndexByName(`GPS_coord[0]`)===void 0?`No GPS data in this log`:`No usable GPS fix in this log`,he=e&&x.value?At(e):null,N=e?{speed:e.getMainFieldIndexByName(`GPS_speed`),distance:e.getMainFieldIndexByName(`gpsDistance`)}:{},A?.setTrack(x.value),V(_.currentBlackboxTime))}function Pe(){return M&&nt(M.fixes,M.baro,M.idle,T.value)}function V(e){if(!A||!j||!x.value)return;let t=j,n=t.getCurrentFrameAtTime(e),r=n?n.current:null,i=A.setTime(e,he?.at(e)??null),a=[];if(i&&(a.push(`Alt ${z.decodeCorrectAltitude(i.u-x.value.groundU,Oe())}`),A.terrainShown)){let e=i.u-A.surfaceU(i.n,i.e);a.push(`AGL ${z.decodeCorrectAltitude(e,Oe())}`)}let o=(e,n)=>z.decodeFieldToFriendly(t,e,n,void 0);r&&N.speed!==void 0&&a.push(o(`GPS_speed`,r[N.speed])),r&&N.distance!==void 0&&a.push(`Home ${o(`gpsDistance`,r[N.distance])}`),pe.value=a.join(` · `),Fe()}function Fe(){if(!A||!j){de.value=``;return}let{coloring:e,max:t}=A.colorScale;de.value=String(e===`speed`?z.decodeFieldToFriendly(j,`GPS_speed`,t*100):z.decodeCorrectAltitude(t,Oe()))}function Ie(){S.value=!S.value,A?.setFollow(S.value),V(_.currentBlackboxTime)}function Le(e){_e={x:e.clientX,y:e.clientY}}function Re(e){let t=_e;if(_e=null,!t||!A||Math.hypot(e.clientX-t.x,e.clientY-t.y)>4)return;let n=A.pickTime(e.clientX,e.clientY);n!==null&&we(n)}return o(C,e=>A?.setGroundSource(e)),o([Se().unitSystem,()=>y.speedInMetersPerSecond],()=>V(_.currentBlackboxTime)),o(E,e=>A?.setTerrain(e)),o(T,()=>{let e=Pe();A&&e&&(x.value=e,A.replaceTrack(e),V(_.currentBlackboxTime))}),o(w,e=>{A?.setColoring(e),Fe()}),i(()=>{A?.setActive(!0),b.value&&A?.resize(b.value.clientWidth,b.value.clientHeight),V(_.currentBlackboxTime)}),a(()=>A?.setActive(!1)),t(()=>{A=new Sn(ce.value),A.onTerrainState=e=>{D.value=e,V(_.currentBlackboxTime)},I=new ResizeObserver(([e])=>{A?.resize(e.contentRect.width,e.contentRect.height)}),I.observe(b.value),se.flight3d={setCurrentTime:V,resize:Ee,setFlightLog:e=>B(ee(e))};let e=se.canvasRefs?.canvas;e&&Ee(e.clientWidth,e.clientHeight),B(_.hasLog?ee(_.flightLog):null)}),oe(()=>{window.removeEventListener(`pointermove`,Me),window.removeEventListener(`pointerup`,Ne),I?.disconnect(),se.flight3d=null,A?.dispose(),A=null}),(e,t)=>{let i=te,a=re,o=Te;return n(),m(`div`,{class:`absolute z-[5] flex flex-col overflow-hidden rounded border border-(--surface-300) bg-(--graph-background) shadow-lg`,style:ae(ve.value)},[h(`div`,{class:`flex min-h-7 shrink-0 cursor-move flex-wrap items-center gap-1 border-b border-(--surface-300) bg-(--surface-100) px-1 py-0.5 select-none`,title:`Drag to move`,onPointerdown:t[5]||=e=>De(e,`move`)},[g(i,{name:`i-lucide-grip-horizontal`,class:`text-(--text-secondary)`}),t[7]||=h(`span`,{class:`truncate text-xs font-medium`},`3D flight`,-1),x.value?(n(),m(`div`,{key:0,class:`ml-auto flex cursor-default flex-wrap items-center justify-end gap-1`,"data-testid":`flight3d-toolbar`,onPointerdown:t[4]||=s(()=>{},[`stop`])},[g(a,{size:`xs`,variant:`soft`,color:S.value?`primary`:`neutral`,icon:`i-lucide-crosshair`,"aria-pressed":S.value,"aria-label":`Follow craft`,title:`Follow craft`,onClick:Ie},null,8,[`color`,`aria-pressed`]),g(a,{size:`xs`,variant:`soft`,color:w.value===`speed`?`primary`:`neutral`,icon:`i-lucide-gauge`,"aria-pressed":w.value===`speed`,"aria-label":`Colour by speed`,title:w.value===`speed`?`Colour by altitude`:`Colour by speed`,onClick:t[0]||=e=>w.value=w.value===`speed`?`altitude`:`speed`},null,8,[`color`,`aria-pressed`,`title`]),ue.value?(n(),d(a,{key:0,size:`xs`,variant:`soft`,color:T.value===`gps`?`primary`:`neutral`,icon:`i-lucide-satellite`,"aria-pressed":T.value===`gps`,"aria-label":`GPS altitude`,title:xe.value,onClick:t[1]||=e=>T.value=T.value===`gps`?`baro`:`gps`},null,8,[`color`,`aria-pressed`,`title`])):c(``,!0),g(a,{size:`xs`,variant:`soft`,color:E.value?`primary`:`neutral`,icon:D.value===`loading`?`i-lucide-loader-circle`:`i-lucide-mountain`,ui:{leadingIcon:D.value===`loading`?`animate-spin`:``},"aria-busy":D.value===`loading`,"aria-pressed":E.value,"aria-label":`Terrain`,title:ye.value,onClick:t[2]||=e=>E.value=!E.value},null,8,[`color`,`icon`,`ui`,`aria-busy`,`aria-pressed`,`title`]),g(o,{modelValue:C.value,"onUpdate:modelValue":t[3]||=e=>C.value=e,items:le,size:`xs`,class:`w-24`,"aria-label":`Ground layer`},null,8,[`modelValue`])],32)):c(``,!0)],32),h(`div`,{ref_key:`viewportRef`,ref:b,class:`relative min-h-0 flex-1`},[h(`canvas`,{ref_key:`canvasRef`,ref:ce,class:`absolute inset-0 block h-full w-full`,onPointerdown:Le,onPointerup:Re},null,544),x.value?(n(),m(r,{key:1},[h(`div`,wn,[h(`span`,null,l(w.value===`speed`?`Speed`:`Altitude`)+` 0`,1),h(`span`,{class:`h-2 w-16 rounded-sm`,style:ae({background:fe}),"aria-hidden":`true`},null,4),h(`span`,null,l(de.value),1)]),h(`div`,{class:`absolute bottom-1 left-1 rounded bg-(--surface-100)/80 px-1.5 py-0.5 text-xs tabular-nums`,title:be.value},l(pe.value),9,Tn),L.value||O.value?(n(),m(`div`,En,[L.value?(n(),m(r,{key:0},[f(l(L.value),1)],64)):c(``,!0),L.value&&O.value?(n(),m(r,{key:1},[f(` · `)],64)):c(``,!0),O.value?(n(),m(`a`,{key:2,href:ne(an).attributionUrl,target:`_blank`,rel:`noopener noreferrer`,class:`underline`},l(ne(an).attribution),9,Dn)):c(``,!0)])):c(``,!0)],64)):(n(),m(`div`,Cn,l(me.value),1))],512),h(`div`,{class:`group absolute right-0 bottom-0 h-5 w-5 cursor-se-resize`,title:`Drag to resize`,onPointerdown:t[6]||=s(e=>De(e,`resize`),[`stop`])},[...t[8]||=[h(`div`,{class:`h-full w-full bg-(--surface-600) transition-colors [clip-path:polygon(100%_0,100%_100%,0_100%)] group-hover:bg-(--primary-500)`},null,-1),h(`svg`,{viewBox:`0 0 20 20`,class:`absolute inset-0 h-full w-full text-(--surface-50)`,"aria-hidden":`true`},[h(`path`,{d:`M9 18 18 9M13 18l5-5`,stroke:`currentColor`,"stroke-width":`1.5`,"stroke-linecap":`round`})],-1)]],32)],4)}}});export{An as default};