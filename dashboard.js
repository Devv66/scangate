"use strict";
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
const reduced=window.matchMedia("(prefers-reduced-motion: reduce)").matches;
const butter=p=>1-Math.pow(1-p,4);
function tick(){const d=new Date();$("#clock").textContent=d.toLocaleTimeString([],{hour12:false});
$("#date").textContent=d.toLocaleDateString([],{weekday:"long",day:"numeric",month:"long"});}
tick();setInterval(tick,1000);
$$("[data-count]").forEach((el,i)=>{const end=+el.dataset.count;
if(reduced){el.textContent=end.toLocaleString();return;}
const delay=350+i*140,duration=1600;let start=null;
function step(t){if(start===null)start=t;
const p=Math.min(1,Math.max(0,(t-start-delay)/duration));
el.textContent=Math.round(end*butter(p)).toLocaleString();
if(p<1)requestAnimationFrame(step);else el.textContent=end.toLocaleString();}
requestAnimationFrame(step);});
const ring=$("#ring"),rate=$("#rate"),target=80;
if(reduced){ring.style.strokeDashoffset=String(553-553*target/100);rate.textContent=target+"%";}
else{let start=null;
function gauge(t){if(start===null)start=t;
const p=Math.min(1,Math.max(0,(t-start-300)/1900)),v=target*butter(p);
ring.style.strokeDashoffset=String(553-553*v/100);rate.textContent=Math.round(v)+"%";
if(p<1)requestAnimationFrame(gauge);else rate.textContent=target+"%";}
requestAnimationFrame(gauge);}
const items=$$("#check li");let ci=0;
function runCheck(){items.forEach((li,i)=>{const done=i<ci;li.classList.toggle("done",done);
li.querySelector(".box").textContent=done?"\u2713":"";});
ci++;if(ci>items.length+1)ci=0;}
runCheck();setInterval(runCheck,1100);
