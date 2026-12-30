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
  return {states,streetNumber,valid,same,display};
})();
if (typeof module !== "undefined") module.exports = EventAddress;
