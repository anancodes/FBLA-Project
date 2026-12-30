"use strict";

const EventAddress = (() => {
  const states = Object.fromEntries(
    "AL Alabama|AK Alaska|AZ Arizona|AR Arkansas|CA California|CO Colorado|CT Connecticut|DE Delaware|DC District of Columbia|FL Florida|GA Georgia|HI Hawaii|ID Idaho|IL Illinois|IN Indiana|IA Iowa|KS Kansas|KY Kentucky|LA Louisiana|ME Maine|MD Maryland|MA Massachusetts|MI Michigan|MN Minnesota|MS Mississippi|MO Missouri|MT Montana|NE Nebraska|NV Nevada|NH New Hampshire|NJ New Jersey|NM New Mexico|NY New York|NC North Carolina|ND North Dakota|OH Ohio|OK Oklahoma|OR Oregon|PA Pennsylvania|RI Rhode Island|SC South Carolina|SD South Dakota|TN Tennessee|TX Texas|UT Utah|VT Vermont|VA Virginia|WA Washington|WV West Virginia|WI Wisconsin|WY Wyoming|PR Puerto Rico|VI United States Virgin Islands|GU Guam|AS American Samoa|MP Northern Mariana Islands"
      .split("|").map(entry => [entry.slice(0,2),entry.slice(3)])
  );
  const streetNumber = /^\d[\w/-]*\s+\S/;
  const line = (value,max) => typeof value === "string" && value.trim() === value && value.length > 0 && value.length <= max && !/[\x00-\x1f\x7f]/.test(value);
  const valid = (a) => a && line(a.street,100) && streetNumber.test(a.street) && line(a.city,60) &&
    Object.hasOwn(states,a.state) && typeof a.zip === "string" && /^\d{5}$/.test(a.zip);
  const same = (a,b) => a && b && ["street","city","state","zip"].every(key=>a[key]===b[key]);
  const display = (a) => `${a.street}, ${a.city}, ${a.state} ${a.zip}`;
  // Expand common US abbreviations only for comparison. Preserve the actual street for display.
  const words = {st:"street",rd:"road",ln:"lane",ct:"court",cir:"circle",blvd:"boulevard",
    way:"way",ave:"avenue",av:"avenue",dr:"drive",pl:"place",hwy:"highway",pkwy:"parkway",
    ter:"terrace",trl:"trail",sq:"square",n:"north",s:"south",e:"east",w:"west",
    ne:"northeast",nw:"northwest",se:"southeast",sw:"southwest"};
  const normalize = text => text.toLowerCase().replace(/[.,]/g," ").trim().split(/\s+/)
    .map(word=>Object.hasOwn(words,word)?words[word]:word).join(" ");

  // Never resolve a partial street or silently choose between two towns with the same street.
  function exact(query,items){
    const q = normalize(query);
    const matches = items.filter(({address:a})=>{
      const street = normalize(a.street);
      if (q===street) return true;
      if (!q.startsWith(street+" ")) return false;
      const rest=q.slice(street.length+1);
      return [a.zip,a.city,a.state,states[a.state],a.city+" "+a.state,a.city+" "+states[a.state]]
        .some(part=>rest===normalize(part) || rest===normalize(part+" "+a.zip));
    });
    return matches.length===1 ? matches[0] : null;
  }

  // Full addresses pasted from a map can still be used without a network connection.
  function pasted(text){
    const parts = text.trim().replace(/,?\s+(United States|USA)$/i,"")
      .match(/^(.+?),\s*([^,]+?)\s*,?\s+([A-Za-z]{2})\s+(\d{5})(?:-\d{4})?$/);
    if (!parts) return null;
    const a={street:parts[1].trim(),city:parts[2].trim(),state:parts[3].toUpperCase(),zip:parts[4]};
    return valid(a) ? a : null;
  }
  return {states,streetNumber,valid,same,display,normalize,exact,pasted};
})();
if (typeof module !== "undefined") module.exports = EventAddress;
