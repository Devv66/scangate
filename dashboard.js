"use strict";
const $=s=>document.querySelector(s),$$=s=>[...document.querySelectorAll(s)];
function tick(){const d=new Date();$("#clock").textContent=d.toLocaleTimeString([],{hour12:false});
$("#date").textContent=d.toLocaleDateString([],{weekday:"long",day:"numeric",month:"long"});}
tick();setInterval(tick,1000);
$$("[data-count]").forEach(el=>{const end=+el.dataset.count,t0=performance.now();
(function step(t){const p=Math.min(1,(t-t0)/1500);el.textContent=Math.round(end*(1-Math.pow(1-p,3))).toLocaleString();
if(p<1)requestAnimationFrame(step);})(t0);});
const ring=$("#ring"),rate=$("#rate"),target=80;let start=null;
function gauge(t){if(!start)start=t;const p=Math.min(1,(t-start)/1900),v=target*(1-Math.pow(1-p,3));
ring.style.strokeDashoffset=String(553-553*v/100);rate.textContent=Math.round(v)+"%";
if(p<1)requestAnimationFrame(gauge);}
requestAnimationFrame(gauge);
const items=$$("#check li");let ci=0;
function runCheck(){items.forEach((li,i)=>{const done=i<ci;li.classList.toggle("done",done);
li.querySelector(".box").textContent=done?"\u2713":"";});
ci++;if(ci>items.length+1)ci=0;}
runCheck();setInterval(runCheck,1100);
