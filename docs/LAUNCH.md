# Altruit release checklist

For a hostname change, use the [domain options and switch checklist](DOMAIN.md) before updating public links.

## Prepare the release

- Use the reviewed GitHub branch as the release candidate. Vercel project **altruit** uses Node 22, matches `package.json`, and serves [altruit.vercel.app](https://altruit.vercel.app/). Pushing `main` builds a production release.
- Run the [build and test suite](../tests/README.md) with Node 22. Use the offline demo as a fallback for the presentation. Run the [Firebase deployment checks](../volunteerhub-web/vh-web/SETUP-FIREBASE.md) against the exact release revision.
- Confirm Spark is still selected and that the Firebase Auth authorized domain and Fraud Defense allowlist include `altruit.vercel.app`. Keep the production Vercel variables on Production. The build requires the public App Check site key for Production. Review Firestore rules and indexes in the existing Firebase project.
- Check the Vercel deployment history. A blocked Git deployment has no usable build. At the release window, coordinate resuming the project, building the reviewed revision, and checking which deployment the public alias serves. Resuming can make the previously assigned deployment available, so coordinate the timing with the team. [Vercel project management](https://vercel.com/docs/projects/managing-projects)

## Prepare the public documents

- Review the Privacy Notice and Terms of Service drafts with the project team. Set a publication date and confirm which mailboxes will respond to support, privacy requests, and event reports.
- Make the Privacy Notice available before sign-up. Explain what is collected, who can see service and guest records, how Firebase, Vercel and reCAPTCHA are used, and how to request access, correction or deletion. Confirm the operator’s status before relying on an exemption under the Texas Data Privacy and Security Act. [Texas Attorney General guidance](https://www.texasattorneygeneral.gov/consumer-protection/file-consumer-complaint/consumer-privacy-rights/texas-data-privacy-and-security-act)
- Confirm the pilot starts at age 13. New accounts and guest QR sign-ups record a yes/no age confirmation without asking for a date of birth. Organizers set and communicate any higher minimum age, supervision, and permission requirements for their own events. Have a process for reports of under-13 accounts or guest records. COPPA can apply to child-directed services and when an operator has actual knowledge it collects or maintains personal information from children under 13. [FTC COPPA guidance](https://www.ftc.gov/business-guidance/resources/complying-coppa-frequently-asked-questions)
- Agree on the retention periods and responsible team member for guest contacts, attendance, submitted hours, notices, safety reports, exports, and account deletion requests. Test deletion with a fixture account and review how to handle club ownership, upcoming shifts, and exported records. Confirm the process for a parent or school that asks to correct or remove records.
- Confirm the school-data workflow with the district before school-directed use or transfer of student records. Pilot clubs should use only reports they have permission to submit. PDF contents are processed in memory, and selected rows are recorded. Approved rows are report-confirmed, staff-pending rows are reviewed by an officer, and other statuses are skipped. The upload process can read the printed status and deduplicate entries. Independent verification of who issued a report or owns it requires a trusted source. [U.S. Department of Education guidance](https://studentprivacy.ed.gov/resources/protecting-student-privacy-while-using-online-educational-services-requirements-and-best) · [Texas Education Code, Chapter 32, Subchapter D](https://tcss.legis.texas.gov/resources/ED/pdf/ED.32.pdf)
- Publish stable links to the approved Privacy Notice and Terms of Service in the public footer, account creation, and guest QR sign-up. Place any terms acceptance beside the submit control and keep it separate from age confirmation. Review mobile, keyboard, and screen-reader behavior after linking the documents.

## Verify the deployed release

1. On a fresh phone, create a test account, verify its email, reset its password, and confirm that the new account starts empty. Confirm the personal goal persists after signing out.
2. Create or use a pilot private club and an open club. Test the correct and incorrect join code, officer permissions, an organizer roster, a signed-in and guest QR signup, and a waitlist promotion from a second browser. Verify that organizers receive the guest contact details needed for event updates.
3. Import a synthetic Detailed Report containing Approved, staff-pending, and another status. Confirm the resulting records and try a duplicate import. Do not use a real student’s report as the release fixture.
4. Verify that sign-in, App Check, Firebase indexes, and Vercel functions work on the new production hostname. View usage in Firebase and Vercel. Use fixture accounts to check that a manager’s selected recipient receives a private Inbox reminder and that a repeat send does not create a duplicate.
5. Confirm the homepage on mobile and desktop and check the deployed commit in Vercel. Keep the previously verified release available for rollback.

## Pilot follow-up

Set a monitored general contact for Help and onboarding. Ask the pilot organizer to publish an actual shift so new volunteers can test the complete workflow. Prioritize club ownership handoff and guest update delivery once the pilot has a process for them. Check the age and privacy workflows again before opening access to another school.
