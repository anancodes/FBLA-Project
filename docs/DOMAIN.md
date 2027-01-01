# Choosing a domain for Altruit

**First choice** is `altruit.app` if the GitHub Education offer covers it and the team accepts its renewal price. For a predictable annual bill under $10 at current rates, choose **`altruit.link`**. Keep Vercel hosting and the existing Firebase project either way.

## What the names cost

Vercel Registrar returned these available, standard-price names on January 1, 2027. Prices are in USD for one year, before possible taxes or fees. Availability can change immediately. No names have been reserved.

| Name | First year at Vercel | Renewal at Vercel | Two years at those rates | Why consider it |
|---|---:|---:|---:|---|
| `altruit.app` | $15 | $15 | $30 | Short and clearly identifies the product. Try the student offer first. |
| `altruit.link` | $7 | $7 | $14 | Easy to say and fits printable QR flyers. |
| `altruit.fyi` | $7 | $7 | $14 | Equally inexpensive, though it sounds like an information site. |
| `joinaltruit.org` | $9.99 | $10.99 | $20.98 | A familiar ending with a clear invitation to volunteer. |
| `altruit.xyz` | $1.99 | $14.29 | $16.28 | Cheap for a one-year pilot. |
| `altruit.tech` | $7.99 | $49 | $56.99 | A separate student program covers a standard name for one year. |

Vercel reported `altruit.com`, `altruit.org` and `altruit.net` unavailable. Check live prices again just before registration. An introductory discount can expire after a year.

## Try the free options first

1. **Ask the school or a sponsoring organization.** If it already owns a domain, ask for `altruit.<their-domain>` and a DNS contact who can publish a CNAME and, if required, verification TXT record. This can cost the team $0 each year. The sponsor controls the address, so agree on who can maintain it after graduation.
2. **Apply for [GitHub Education](https://docs.github.com/en/education/about-github-education/github-education-for-students/apply-to-github-education-as-a-student).** Students aged 13 or older at a diploma-granting high school can apply with their own GitHub account and proof of enrollment. In the [Student Developer Pack](https://education.github.com/pack), open the Name.com benefit. It lists select names including `.app` and `.dev`. Search for `altruit.app` there. Verify the exact name, free period, renewal, privacy fee and auto-renew setting before you accept. The Vercel quote above is separate from the [Name.com renewal price](https://www.name.com/pricing).
3. **Consider the [sponsored .tech year](https://get.tech/github-student-developer-pack)** if the first option is unavailable. Confirm the provider's own renewal cost. Avoid starting with this name if you would have to change every public link next year.

No permanently free independent registration was verified. For any registrar, check its age and registrant requirements. Agree on who holds the registration for the project, who pays for renewal and how ownership will transfer. Use individual delegated access where possible, two-factor authentication, a recovery email outside the new domain and a renewal reminder at least 30 days ahead. A domain registration does not create email inboxes.

## Switch without losing event links

Use one exact production hostname. The steps below use `altruit.app` as an example. Substitute the name you actually register.

1. **Prepare the rollback.** Record the current production deployment, origin and DNS configuration. Vercel currently serves `altruit.vercel.app` and `fbla-project-zeta.vercel.app`. Keep both attached. Save a working existing event QR link privately to test the redirect. Treat the query token as sensitive.
2. **Authorize the hostname.** Add the new hostname in [Firebase Authentication → Settings → Authorized domains](https://firebase.google.com/docs/auth/web/passing-state-in-email-actions). Also add it to the existing [reCAPTCHA Enterprise website key](https://docs.cloud.google.com/recaptcha/docs/create-key-website) used by [Firebase App Check](https://firebase.google.com/docs/app-check/web/recaptcha-enterprise-provider). Allow up to 30 minutes for key changes. Review any HTTP referrer restrictions on the Firebase browser key. Keep old authorizations through the transition. Leave the Firebase project, SDK authDomain, database and private keys unchanged.
3. **Connect the name.** In the existing Altruit Vercel project, open [Settings → Domains → Add Existing](https://vercel.com/docs/domains/working-with-domains/add-a-domain) and assign it to Production. At the DNS provider, use the exact records Vercel displays, typically an A record for the root, CNAME for a subdomain and a TXT record if verification is requested. Preserve unrelated records, especially MX, SPF, DKIM and DMARC. Leave school nameservers alone. Wait for domain verification and a valid HTTPS certificate. [The .app registry requires HTTPS](https://www.registry.google/domains/app/).
4. **Cut over together.** In Vercel Production set `ALTRUIT_URL=https://altruit.app` with no path, redeploy and promptly configure [domain redirects](https://vercel.com/docs/domains/working-with-domains/deploying-and-redirecting) from both old aliases and any `www` variant to the new hostname. Start with a temporary redirect if possible. The API in `functions/runtime.js` checks the exact origin. During the switch, one host may serve HTML while its API rejects requests. Use a quiet period, ask users to reload open tabs and keep the origin check strict.
5. **Verify before printing anything.** On a phone and desktop, test the landing page, demo, new sign-in, email verification, password reset, App Check, an existing QR preview, a new QR and a test signup using a controlled event. Check that redirects preserve `?shift=…` and that the browser lands on `#join`. Test a bookmarked `#manage` link too. Hash fragments are handled by the browser. Users may need to sign in again because authentication, demo data and device preferences are scoped to the original site. Shared Firebase records stay in place.
6. **Publish the permanent address.** After verification, make redirects permanent, update the README, deployment notes, public links, QR materials and any email templates. Keep old links redirecting. Review Firebase and Vercel error rates and remove obsolete authorizations only when old verification links have aged out.
7. **Roll back if a core flow fails.** Remove redirects pointing away from the previous site, restore the prior production origin and deployment, verify access on the old host and temporarily redirect the new name back. Check for redirect loops first. Never turn off App Check to work around an origin mismatch.

## Help people find Altruit

A short domain helps people remember the address. [Google's SEO guidance](https://developers.google.com/search/docs/fundamentals/seo-starter-guide) says the usual domain ending has little impact on ranking. Give the public landing page a descriptive title such as “Altruit | Volunteer opportunities and service hours”, set its canonical URL after the choice is final, verify the new domain in Search Console and [request indexing](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl). Ask clubs and the school to link to it from their public pages. Keep member pages and guest QR tokens out of public sitemaps.
