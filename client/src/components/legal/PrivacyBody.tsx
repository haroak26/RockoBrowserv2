export function PrivacyBody() {
  return (
    <div className="space-y-3 text-sm leading-7 text-muted-foreground">

      <h2 className="text-base font-semibold text-foreground pt-4">1) Who we are</h2>
      <p>Rocko is a launch and feedback platform operated by Rocko.</p>
      <p>For data protection matters, you can contact us at:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Privacy and security:</strong> privacy@askrocko.com</li>
        <li><strong className="text-foreground">General:</strong> support@askrocko.com</li>
        <li><strong className="text-foreground">Abuse reports:</strong> report@askrocko.com</li>
      </ul>
      <p>Rocko is the data controller for personal data collected through your use of the Service, except where we process data on your behalf as a data processor (see Section 6.3).</p>

      <h2 className="text-base font-semibold text-foreground pt-4">2) Information we collect</h2>
      <p>We collect and process personal data across several categories depending on how you interact with Rocko.</p>

      <h3 className="text-sm font-semibold text-foreground pt-3">2.1 Account and profile data</h3>
      <p>When you sign up for a Rocko account, we collect:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Email address (required)</li>
        <li>Password (hashed with scrypt and a unique salt, never stored in plaintext)</li>
        <li>Username (auto-generated from your email)</li>
        <li>Display name and avatar image (optional)</li>
        <li>Email verification status and verification tokens</li>
        <li>TOTP secret (if you enable authenticator-app two-factor authentication)</li>
        <li>Theme preference (system, light, or dark)</li>
        <li>Onboarding progress indicators</li>
        <li>Communication preferences for marketing emails, product updates, security alerts, and billing updates</li>
        <li>WaitBase newsletter subscription status and frequency</li>
      </ul>

      <h3 className="text-sm font-semibold text-foreground pt-3">2.2 Workspace and team data</h3>
      <p>When you create or join a workspace, we collect:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Workspace name and slug</li>
        <li>Workspace logo or brand assets you upload</li>
        <li>Member email addresses, display names, avatars, and role assignments (owner, admin, editor, viewer)</li>
        <li>Invitation status and invite tokens for pending members</li>
      </ul>

      <h3 className="text-sm font-semibold text-foreground pt-3">2.3 Waitlist, member, and community data</h3>
      <p>When you create waitlists and communities and collect signups, we process:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Waitlist and community pages you create, including names, slugs, templates, branding, and form configuration</li>
        <li>Member details submitted through your signup forms, such as email address, name, and any custom answers you ask for</li>
        <li>Confirmation status, referral codes, referral counts, and queue positions</li>
        <li>Community content such as posts, comments, roadmap items and changelog entries</li>
        <li>Waitlist and community analytics, including signup and engagement counts</li>
      </ul>

      <h3 className="text-sm font-semibold text-foreground pt-3">2.4 Billing and subscription data</h3>
      <p>When you subscribe to a paid plan, we process:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Plan tier, subscription status, billing period, and renewal date</li>
        <li>Stripe customer and subscription identifiers (we do not process or store full payment card numbers; card details are handled by Stripe)</li>
        <li>Payment and invoice records needed to bill the Service</li>
      </ul>

      <h3 className="text-sm font-semibold text-foreground pt-3">2.5 Session and device data</h3>
      <p>When you use the Rocko web application, we automatically collect:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>IP address (used for session tracking, security monitoring, and rate limiting)</li>
        <li>Browser, operating system, and device type derived from your user agent</li>
        <li>Session identifiers stored in HTTP-only cookies</li>
        <li>Last active timestamp for session management</li>
        <li>Audit records of account activity such as sign-ins, password and two-factor changes, and waitlist, community, or domain configuration changes</li>
      </ul>

      <h2 className="text-base font-semibold text-foreground pt-4">3) How we use information</h2>
      <p>We use your personal data for the following purposes:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Service delivery:</strong> to create and maintain your account, process your workspace configuration, run your waitlists and communities, and deliver all features of the platform.</li>
        <li><strong className="text-foreground">Security and abuse prevention:</strong> to detect and prevent unauthorised access, spam, denial-of-service attacks, and other malicious activity. This includes rate limiting, session validation, and audit logging.</li>
        <li><strong className="text-foreground">Customer support:</strong> to respond to your enquiries and troubleshoot technical issues.</li>
        <li><strong className="text-foreground">Service improvement:</strong> to analyse usage patterns, identify bugs, and improve platform performance and reliability.</li>
        <li><strong className="text-foreground">Billing and account management:</strong> to process payments, produce invoices, manage subscription renewals, and communicate about billing matters.</li>
        <li><strong className="text-foreground">Service communications:</strong> to send security alerts (such as new sign-in notifications) and billing updates. These messages are part of the Service and cannot be disabled, but they are shown in your account settings so you can see what is active.</li>
        <li><strong className="text-foreground">Marketing and product updates:</strong> to send marketing emails, product update emails and the WaitBase newsletter where permitted. You can opt out at any time in your account settings or by emailing support@askrocko.com.</li>
        <li><strong className="text-foreground">Compliance:</strong> to meet our legal and regulatory obligations, including tax record-keeping and responding to lawful data access requests.</li>
      </ul>
      <p>We do not sell your personal data. Our analytics are first-party and do not involve third-party advertising or tracking technologies.</p>

      <h2 className="text-base font-semibold text-foreground pt-4">4) Legal basis for processing (UK GDPR / EU GDPR)</h2>
      <p>Where the UK GDPR or EU GDPR applies, we rely on the following lawful bases:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Contract performance (Article 6(1)(b)):</strong> most account and service data is processed because it is necessary to perform our contract with you, to provide the Rocko platform as requested.</li>
        <li><strong className="text-foreground">Legitimate interests (Article 6(1)(f)):</strong> we rely on legitimate interests for security monitoring, fraud prevention, service improvement, and direct marketing to existing customers where applicable. We balance these against your rights and interests and you may object at any time.</li>
        <li><strong className="text-foreground">Consent (Article 6(1)(a)):</strong> where we rely on consent (for example, marketing communications to new contacts), you can withdraw consent at any time without affecting the lawfulness of processing before withdrawal.</li>
        <li><strong className="text-foreground">Legal obligation (Article 6(1)(c)):</strong> we process certain data (such as billing records) to comply with tax and accounting obligations.</li>
      </ul>

      <h2 className="text-base font-semibold text-foreground pt-4">5) Cookies and local storage</h2>
      <p>We use the following cookies and similar technologies:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Session cookie (connect.sid):</strong> required for authentication. This is an HTTP-only, SameSite cookie with a 7-day expiry. It stores a signed session identifier linked to your authenticated session on the server.</li>
        <li><strong className="text-foreground">Local storage (waitimo_cookie_consent):</strong> stores your cookie consent preference so we do not prompt you again.</li>
        <li><strong className="text-foreground">Local storage (application cache):</strong> stores cached application data on your device to improve load times.</li>
      </ul>
      <p>These are strictly necessary for the Service to function. We do not use advertising cookies, tracking pixels, or third-party analytics. You can clear cookies and local storage at any time from your browser settings, though clearing the session cookie will sign you out.</p>

      <h2 className="text-base font-semibold text-foreground pt-4">6) Data sharing and subprocessors</h2>
      <p>We share personal data only with service providers who need it to operate the platform. Each subprocessor is contractually bound to process data only on our documented instructions, maintain appropriate security measures, and flow down the same obligations.</p>

      <h3 className="text-sm font-semibold text-foreground pt-3">6.1 Current subprocessors</h3>
      <div className="overflow-x-auto">
        <table className="w-full text-sm border-collapse">
          <thead>
            <tr className="border-b border-border text-left">
              <th className="py-2 pr-4 font-semibold text-foreground">Subprocessor</th>
              <th className="py-2 pr-4 font-semibold text-foreground">Purpose</th>
              <th className="py-2 font-semibold text-foreground">Location</th>
            </tr>
          </thead>
          <tbody className="divide-y divide-border">
            <tr>
              <td className="py-2 pr-4">Cloudflare, Inc.</td>
              <td className="py-2 pr-4">Content delivery, frontend hosting, and custom domain provisioning</td>
              <td className="py-2">United States (global network)</td>
            </tr>
            <tr>
              <td className="py-2 pr-4">Liquid AI, Inc.</td>
              <td className="py-2 pr-4">AI model inference for chat replies, waitlist drafts, and feedback triage decisions</td>
              <td className="py-2">United States</td>
            </tr>
            <tr>
              <td className="py-2 pr-4">Neon, Inc.</td>
              <td className="py-2 pr-4">PostgreSQL database hosting and object storage for uploaded avatars, workspace logos, and waitlist assets</td>
              <td className="py-2">European Union (Frankfurt)</td>
            </tr>
            <tr>
              <td className="py-2 pr-4">Render</td>
              <td className="py-2 pr-4">Application programming interface hosting</td>
              <td className="py-2">European Union (Frankfurt)</td>
            </tr>
            <tr>
              <td className="py-2 pr-4">Stripe, Inc.</td>
              <td className="py-2 pr-4">Payment processing, subscription management, and invoices</td>
              <td className="py-2">United States</td>
            </tr>
            <tr>
              <td className="py-2 pr-4">Resend, Inc.</td>
              <td className="py-2 pr-4">Transactional email delivery, including signup confirmations and member updates</td>
              <td className="py-2">United States</td>
            </tr>
            <tr>
              <td className="py-2 pr-4">Google LLC</td>
              <td className="py-2 pr-4">Web font delivery</td>
              <td className="py-2">United States</td>
            </tr>
          </tbody>
        </table>
      </div>
      <p className="pt-2">We will update this list before adding or replacing a subprocessor that processes personal data, as described in Section 12.</p>

      <h3 className="text-sm font-semibold text-foreground pt-3">6.2 Email delivery</h3>
      <p>To confirm signups and deliver waitlist notifications, community messages, and member updates, Rocko shares member email addresses and message content with the email provider listed above (Resend). These providers process the data solely to deliver the messages on our behalf. We do not use your member data for advertising, and our agreements with these providers restrict their use of the data to providing the service.</p>

      <h3 className="text-sm font-semibold text-foreground pt-3">6.3 Our role when processing your member data</h3>
      <p>When you collect members or run a community on Rocko, Rocko acts as a <strong className="text-foreground">data processor</strong> on your behalf and you remain the data controller for that data.</p>

      <h2 className="text-base font-semibold text-foreground pt-4">7) Data retention</h2>
      <p>We retain personal data only as long as necessary to fulfil the purposes for which it was collected, or as required by applicable law.</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Account data:</strong> retained while your account is active. When you delete your account, your account record and associated data are deleted immediately.</li>
        <li><strong className="text-foreground">Workspace, waitlist, and community data:</strong> retained while the workspace is active. Deleting your account deletes workspaces you own and their associated waitlists, member records, and community content.</li>
        <li><strong className="text-foreground">Billing records:</strong> retained as required by applicable tax and accounting law (typically up to 7 years from the end of the relevant financial year). Payment card details are held by Stripe, not by us.</li>
        <li><strong className="text-foreground">Session records and audit logs:</strong> retained while your account is active for security purposes and deleted when your account is deleted.</li>
        <li><strong className="text-foreground">Communication preferences:</strong> retained until you change them or delete your account.</li>
        <li><strong className="text-foreground">Backups:</strong> encrypted backup copies may persist for a limited period after deletion before being overwritten.</li>
      </ul>

      <h2 className="text-base font-semibold text-foreground pt-4">8) Data security</h2>
      <p>We implement technical and organisational measures to protect your personal data, including:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Password hashing using scrypt with per-user unique salts; plaintext passwords are never stored</li>
        <li>TLS encryption for data in transit between clients and our servers, and between our servers and third-party services</li>
        <li>Encryption at rest provided by our database and storage infrastructure providers</li>
        <li>HTTP-only, SameSite session cookies with a 7-day expiry</li>
        <li>Rate limiting on authentication endpoints (20 requests per 15-minute window per IP) and on public endpoints</li>
        <li>Two-factor authentication using an authenticator app (TOTP), with support for email sign-in alerts when we detect a new device on password sign-in</li>
        <li>Sign-in activity and active sessions visible in your Account settings, where you can sign out other sessions</li>
      </ul>
      <p>While we implement these measures, no method of electronic storage or transmission is 100% secure. We encourage you to use a strong, unique password and to enable two-factor authentication.</p>

      <h2 className="text-base font-semibold text-foreground pt-4">9) International data transfers</h2>
      <p>Rocko is developed and operated from the United Kingdom. The majority of our infrastructure is hosted in the European Union, which offers a robust data protection framework. Some of our hosting providers and subprocessors operate in the United States, so limited processing may take place outside the UK and EEA.</p>
      <p>Where we transfer personal data from the UK or EEA to a country without an adequacy decision (such as the United States), we rely on:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Standard Contractual Clauses (SCCs)</strong> as adopted by the European Commission under Implementing Decision 2021/914 and the UK International Data Transfer Addendum (IDTA) issued by the Information Commissioner's Office under Section 119A of the Data Protection Act 2018.</li>
        <li>Where a subprocessor is self-certified under the <strong className="text-foreground">UK-US Data Bridge</strong> or <strong className="text-foreground">EU-US Data Privacy Framework</strong>, we rely on that certification as an adequate transfer mechanism.</li>
      </ul>

      <h2 className="text-base font-semibold text-foreground pt-4">10) Your rights and choices</h2>
      <p>Depending on your location, you have the following rights regarding your personal data. You can exercise most of them directly from your Account settings page.</p>

      <h3 className="text-sm font-semibold text-foreground pt-3">10.1 UK GDPR / EU GDPR rights</h3>
      <p>If you are located in the UK or European Economic Area, you have the right to:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Access (Article 15):</strong> request a copy of the personal data we hold about you.</li>
        <li><strong className="text-foreground">Rectification (Article 16):</strong> correct inaccurate or incomplete data, which you can do directly in Account Settings.</li>
        <li><strong className="text-foreground">Erasure (Article 17):</strong> request deletion of your data, which you can also do directly via Account Settings &gt; Danger Zone.</li>
        <li><strong className="text-foreground">Restriction (Article 18):</strong> restrict processing of your data while a dispute is being resolved.</li>
        <li><strong className="text-foreground">Portability (Article 20):</strong> receive your data in a structured, machine-readable format.</li>
        <li><strong className="text-foreground">Objection (Article 21):</strong> object to processing based on legitimate interests, including direct marketing.</li>
        <li><strong className="text-foreground">Withdraw consent:</strong> where processing is based on consent, you may withdraw at any time without affecting the lawfulness of processing before withdrawal.</li>
        <li><strong className="text-foreground">Lodge a complaint:</strong> with the Information Commissioner's Office (ICO) in the UK or your local supervisory authority in the EEA.</li>
      </ul>

      <h3 className="text-sm font-semibold text-foreground pt-3">10.2 California rights (CCPA/CPRA)</h3>
      <p>If you are a California resident, the California Consumer Privacy Act (CCPA) as amended by the California Privacy Rights Act (CPRA) grants you the right to:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">Know:</strong> request disclosure of the categories and specific pieces of personal data we collect, use, and disclose.</li>
        <li><strong className="text-foreground">Correction:</strong> request correction of inaccurate personal data.</li>
        <li><strong className="text-foreground">Deletion:</strong> request deletion of personal data we have collected from you, subject to certain exceptions.</li>
        <li><strong className="text-foreground">Non-discrimination:</strong> we will not discriminate against you for exercising any of your CCPA/CPRA rights.</li>
        <li><strong className="text-foreground">Opt out of sale/sharing:</strong> Rocko does not sell personal data and does not share personal data for cross-context behavioural advertising.</li>
        <li><strong className="text-foreground">Limit use of sensitive personal data:</strong> Rocko only uses sensitive personal data as necessary to provide the Service.</li>
      </ul>
      <p>You may exercise your California rights using the self-service tools in Account Settings. We will verify your identity before processing your request using the information associated with your account.</p>

      <h3 className="text-sm font-semibold text-foreground pt-3">10.3 Data deletion and abuse prevention</h3>
      <p>You can permanently delete your account and associated data at any time from Account &gt; Danger Zone. Deletion is immediate and irreversible.</p>
      <p>When you delete your account, we keep your email address — and only your email address — for 14 days in a deletion record. This is used solely to prevent repeated abuse of our free tier. If a new account is created with that email address during those 14 days, the email address is permanently added to our blocked-signup list and cannot be used to create another account. Blocked email addresses (email only, with no profile data) are kept indefinitely for abuse prevention and are not automatically deleted.</p>
      <p>We process this limited information on the basis of our legitimate interests in preventing fraud, abuse and repeated misuse of the Service (Article 6(1)(f) UK GDPR / EU GDPR). It is not used for marketing or profiling.</p>

      <h2 className="text-base font-semibold text-foreground pt-4">11) Children's privacy</h2>
      <p>Rocko is not directed to children, and you must be at least 18 years old to use the Service. We do not knowingly collect personal data from children. If you believe a child has provided us with personal data, please contact us at privacy@askrocko.com and we will investigate and delete the data promptly.</p>

      <h2 className="text-base font-semibold text-foreground pt-4">12) Changes to this policy</h2>
      <p>We may update this Privacy Policy from time to time. If we make material changes, including changes to our subprocessors, we will notify you by email (to the address associated with your account) or through an in-app notification at least 14 days before the changes take effect. The "Last updated" date at the top of this policy reflects the most recent revision. Your continued use of Rocko after the effective date constitutes acceptance of the updated policy.</p>

      <h2 className="text-base font-semibold text-foreground pt-4">13) Contact and complaints</h2>
      <p>If you have questions, concerns, or requests regarding this Privacy Policy or our data practices, please contact us:</p>
      <ul className="list-disc space-y-1 pl-5">
        <li><strong className="text-foreground">General:</strong> support@askrocko.com</li>
        <li><strong className="text-foreground">Privacy and security:</strong> privacy@askrocko.com</li>
        <li><strong className="text-foreground">Abuse reports:</strong> report@askrocko.com</li>
      </ul>
      <p>If you are in the UK, you have the right to lodge a complaint with the Information Commissioner's Office (ICO):</p>
      <ul className="list-disc space-y-1 pl-5">
        <li>Website: <a href="https://ico.org.uk" className="text-foreground underline">ico.org.uk</a></li>
        <li>Post: Information Commissioner's Office, Wycliffe House, Water Lane, Wilmslow, Cheshire, SK9 5AF</li>
        <li>Helpline: 0303 123 1113</li>
      </ul>
      <p>If you are in the EEA, you may lodge a complaint with your local supervisory authority.</p>

    </div>
  );
}
