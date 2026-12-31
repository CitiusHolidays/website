/**
 * The published Privacy Policy.
 *
 * Every sentence describes what the website, the staff CRM and the two apps do today, or a
 * decision the director made (the periods in docs/DATA_RETENTION.md). When that code changes,
 * change the sentence too. privacyPolicy.test.js ties the periods, processors and company facts
 * to their sources.
 */

import { getPublicOffices } from "@/data/publicContacts";
import { policyLink, richText } from "./policyText";

/** Shown at the top of the policy. Set it to the day this version is published. */
export const PRIVACY_POLICY_DATE = "31 December 2026";

/** The registered company, as recorded in src/data/yearsInBusiness.mjs. */
export const COMPANY = {
  cin: "U74999WB2016PTC218250",
  legalName: "Citius Holidays Private Limited",
};

const offices = getPublicOffices("contact");
const kolkataOffice = offices.find((office) => office.id === "kolkata");

/** Who answers privacy requests and complaints (owner decision, 31 Dec 2026). */
const GRIEVANCE_CONTACT = {
  address: kolkataOffice.address.contact,
  email: "info@citiusholidays.com",
  phone: kolkataOffice.displayPhone,
  title: `Grievance Officer, ${COMPANY.legalName}`,
};

const contactLink = policyLink("/contact", "Contact page");
const accountDeletionLink = policyLink(
  "/account?tab=settings#delete-account",
  "Account → Settings"
);
const termsLink = policyLink("/policies?view=terms", "Terms & Conditions");

export const privacyPolicy = {
  content: [
    {
      heading: "1. Who we are",
      list: [
        `${COMPANY.legalName} (“Citius”, “we”, “us”) decides why and how the personal data in this policy is used. Our company number (CIN) is ${COMPANY.cin}. India’s Digital Personal Data Protection Act, 2023 (the “Act”) calls a company in this role a Data Fiduciary.`,
        ...offices.map(
          (office) =>
            `${office.city} office: ${office.address.contact}. Phone: ${office.displayPhone}.`
        ),
        richText("You can also reach us through our ", contactLink, "."),
        "This policy covers citiusholidays.com, your Citius account, our app for travellers, and the records we keep about people who travel with us.",
        "Airlines, hotels, payment pages and other websites we link to have their own privacy policies. This policy does not cover them.",
      ],
    },
    {
      heading: "2. The personal data we collect",
      subsections: [
        {
          list: [
            "Your name, and your email address or phone number.",
            "What you tell us about the trip, such as the destination, your message, the number of travellers and your preferred date.",
            "The time you agreed that we may contact you about the enquiry.",
          ],
          title: "When you send an enquiry (Contact page or Citius Concierge)",
        },
        {
          list: [
            "Your name, email address and password. We store the password only in scrambled (hashed) form.",
            "If you sign in with Google: the name, email address and profile photo Google shares with us.",
            "A phone number, if you add one to your profile.",
            "A record of each sign-in, which may include your IP address and browser or device details.",
          ],
          title: "When you create a Citius account",
        },
        {
          list: [
            "We agree a price with you first. You then pay our invoice. We may send you a payment link from Cashfree, our payment provider.",
            "To make the link, we give Cashfree your name, your phone number, your email address if you gave us one, the amount and what the payment is for. We may ask Cashfree to text or email the link to you.",
            "You enter your card, UPI or bank details on Cashfree’s page. We do not receive or store your card details.",
            "With the link we keep your name, the amount, what it is for, the last four digits of your phone number, a shortened form of your email address, and a scrambled code made from both. The code lets us tell whether a repeated request is for the same person.",
            "Cashfree tells us when a payment or refund happens, with its reference numbers.",
            "If you booked and paid on our website in the past, we keep that booking: the trip, travellers, amount, status and payment references, and the tax invoice if there is one.",
          ],
          title: "When you pay us",
        },
        {
          list: [
            "Name, gender, phone number and email address.",
            "Food preferences and any special requests. A special request can include health information, so please tell us only what we need to look after you.",
            "Room type, who you share a room with, and your hotel.",
            "Travel dates, departure city, flights, tickets and booking references.",
            "Visa status and appointment dates.",
            "Passport details: number, nationality, date and place of birth, sex, place of issue, and issue and expiry dates. We may also keep a scan of the passport.",
            "Whether you travel as an employee, client or guest of the organiser, and who pays for the trip.",
            "Whether you have given or withdrawn permission for us to contact you about future trips.",
            "For a traveller under 18: that they are a child, the parents or guardians they travel with, and whether we have received parental consent.",
          ],
          title: "When you travel with us",
        },
        {
          list: [
            "If you fill in a feedback form after a trip: your comments, your name if you give it, and any photos you add. If you send feedback from our app, we add the name and email address from your traveller record. We remove location and camera details from the photos.",
            "If you use the sacred places passport: the places you mark, the dates you add and your trip list. Until you sign in, they stay in your browser and are not sent to us. When you sign in, we save them to your account. Your name appears on the leaderboard only if you choose to join. Others then see the name you type, your points and how many places you have visited, but not which ones. You can leave the leaderboard at any time. If you joined one of our trips in our app, we add the sacred places of that trip to your passport after it ends. If your access to the trip ends, we take them out again.",
            "If you used an earlier version of Sacred Bharat while signed in, we still hold what you saved then. The temples you visited or saved are now in your passport. Your display name, bio, home city, notes and groups are not shown on any page of our website today.",
            "If you use our event photo booth: your photo stays on your device and is not sent to us. We count how often the booth is used, without names or photos.",
          ],
          title: "Feedback, Sacred Bharat and the photo booth",
        },
      ],
    },
    {
      heading: "3. Why we use your data",
      list: [
        "To reply to your enquiry and plan your trip.",
        "To run your account, keep it secure and show you your trips.",
        "To arrange and deliver your trip: flights, hotels, visas, transfers, rooms and help while you travel.",
        "To take payments, issue invoices and make refunds.",
        "To ask for your feedback and improve our trips.",
        "To keep our website and systems secure, and to stop spam, abuse and fraud.",
        "To meet our legal duties, such as tax records and visa and immigration rules.",
        "To tell you about future trips, but only if you have given us permission. You can withdraw it at any time.",
        "We use your data with your consent, or where the law allows us to use it without asking, for example to keep the records that tax law requires.",
      ],
    },
    {
      heading: "4. Your consent",
      list: [
        "The box you tick on our enquiry forms lets us contact you about that enquiry. It does not sign you up for marketing.",
        "Sending feedback or using the photo booth does not sign you up for marketing either.",
        "You can withdraw your consent at any time. Contact us using the details in section 14.",
        "Withdrawing consent does not change what we did before. If we need the data to run your trip, we may not be able to continue with your booking.",
      ],
    },
    {
      heading: "5. WhatsApp and RCS messages",
      list: [
        "We are preparing to send messages about your trip by WhatsApp or RCS. RCS messages arrive in your phone’s own messaging app.",
        "We will send these messages only to people who have agreed to get them.",
        "They will go through a service called Sent.dm. We will share your phone number and the message with it, and it passes them to WhatsApp or the mobile network for delivery.",
        "You can stop these messages at any time. Tell us using the details in section 14. Stopping them does not affect your trip.",
      ],
    },
    {
      heading: "6. AI chat",
      list: [
        "Citius Concierge, the chat on our website, uses AI models to write its replies. What you type goes to a service called OpenRouter, which passes it to NVIDIA, the company that runs the model.",
        "If you ask for a route idea in the sacred places passport, the place you chose goes to the same service. If you ask from a trail, the trail’s name and its places go too. Nothing else in your passport does.",
        "These companies may keep what you send under their own terms.",
        "Please do not type passport, payment or other sensitive details into the chat. If you want us to contact you, use the contact form in the chat. We do not attach the conversation to your enquiry.",
        "We do not store your conversation on our servers. Your browser keeps it until you close the tab.",
        "We keep a short usage record for 30 days: the model, the response time, the size of the request and whether it worked. It does not contain what you typed.",
        "We do not use AI to make decisions about you.",
      ],
    },
    {
      heading: "7. Who we share your data with",
      subsections: [
        {
          list: [
            "Airlines, hotels, transport companies, local partners and event partners who provide the services in your trip.",
            "Consulates, visa centres and immigration authorities, when we help with your visa.",
            "Insurers, if we arrange travel insurance for you.",
          ],
          title: "To deliver your trip",
        },
        {
          list: [
            "Vercel runs our website and gives us page-view and speed statistics.",
            "Convex runs our database and file storage.",
            "Resend sends our emails, such as sign-in emails, trip invites and enquiry alerts to our team.",
            "Cashfree takes payments, as described in section 2.",
            "Sent.dm will deliver WhatsApp and RCS messages when we start sending them, as described in section 5.",
            "Google provides “Continue with Google” sign-in, and Google Drive for passport scans, as described in section 11.",
            "Cloudflare Turnstile checks that forms and chat are used by people, not bots. It receives your IP address for this check.",
            "OpenRouter and the AI company named in section 6 run our chat.",
            "Sanity stores our gallery and Journal content. Your browser may load pictures from it.",
          ],
          title: "Companies that provide services to us",
        },
        {
          list: [
            "The person or company who organised your group trip can see the trip details and the price in their account. We do not show the price to the other travellers there.",
            "Government or law-enforcement authorities, when the law requires it.",
            "We do not sell your personal data.",
          ],
          title: "Others",
        },
      ],
    },
    {
      heading: "8. Company and group trips",
      list: [
        "When a company books a trip for its employees, dealers or guests, it usually sends us the travellers’ details. The company should share only details it is allowed to share.",
        "The company may also decide how some of the data is used. That depends on our contract with it.",
        "You can always contact us about your own data. We will help you, or pass your request to the company if it is the one to answer.",
      ],
    },
    {
      heading: "9. Children",
      list: [
        "We treat anyone under 18 on the first day of the trip as a child.",
        "We do not invite children to our app. Only an adult can open a trip there.",
        "We can link a child’s record to up to two parents or guardians on the same trip. In the app, a parent or guardian sees the child’s name and whether the passport, visa and ticket are ready. They do not see the documents.",
        "We ask a parent or guardian to agree to our use of the child’s data. They can agree in the app, and withdraw it there. Our team can also record that we have received parental consent, with who recorded it and when.",
        "We do not show advertising to children or track them for advertising.",
      ],
    },
    {
      heading: "10. Data outside India",
      list: [
        "For a trip abroad, we share traveller details with airlines, hotels, local partners and visa authorities in the countries you visit. They handle the data under the laws of those countries.",
        "Some of the companies in section 7 may store or process data outside India. This includes our database, email and AI chat providers.",
        "We will follow any limit the Government of India sets on sending data to particular countries.",
      ],
    },
    {
      heading: "11. How we protect your data",
      list: [
        "We encrypt passport details and passport scans before we store them in our system. Beside them we keep the name, the expiry date, the last four characters of the passport number and a coded form of the number. We use these to warn about expiry and to find the right passport.",
        "Passport scans may also be kept in a Google Drive folder for the trip. Our system can read the names and passport details from that folder. To do this, Google makes a temporary document from each scan, and we delete that document afterwards. If Google does not confirm the deletion, we try again.",
        "Details read from a scan are marked as not checked until a member of our staff has compared them with the passport.",
        "Staff can open passport details only if their role allows it. We keep a record each time someone opens them.",
        "Tour managers use our staff app, Citius Connect. There they can open passports only for their own group, and only from the day before the trip starts until the day after it ends. We record each time they do.",
        "Our website uses an encrypted connection (HTTPS), checks for bots and limits on repeated requests.",
        "No system is completely secure. If your personal data is exposed in a breach, we will tell you and the authorities as the law requires.",
      ],
    },
    {
      heading: "12. How long we keep your data",
      subsections: [
        {
          list: [
            "Website enquiries that our team did not take further: 2 years.",
            "Enquiries our team worked on, with the quotes we made: as long as we need them for our business records. You can ask us to delete them.",
            "Customer accounts: until you delete your account, or 3 years after its last activity. An account with saved Sacred Bharat data is kept until you delete it.",
            "Bookings, payment records and invoices: at least 8 years, as tax rules require.",
            "Traveller records: 3 years after the trip. After that we remove the name, contact details and other personal details, and keep only what we need for trip counts and financial records.",
            "Passport files, passport details and anything our system read from a passport scan in Google Drive: deleted 90 days after the trip ends. The name we confirmed for a traveller stays with the traveller record. The original files in Google Drive stay there until a person deletes them.",
            "Feedback responses and photos: 3 years.",
            "Our office staff’s access and activity logs: 1 year.",
            "Records of each time a tour manager opens a passport in Citius Connect: 1 year after the trip. Only our Operations Head and Admin can see them.",
            "Sacred Bharat profiles, visits and saved places: until you delete your account.",
            "Staff office check-in records: 92 days.",
            "If a trip has no dates in our records, we cannot count these periods, so we keep its records until the dates are added.",
          ],
          title: "Our records",
        },
        {
          list: [
            "Files our staff delete from a trip record can be restored for 14 days and are then permanently deleted.",
            "Temporary passenger list exports expire after 15 minutes and are then deleted.",
            "AI chat usage records and records of the earlier Sacred Bharat quiz: 30 days.",
            "The scrambled IP address we use to stop abuse of the photo booth: 1 day.",
            "You are signed out after 30 days without using your account. Email verification and password reset links expire after 1 hour.",
            "Sign-in links for our app expire after 10 minutes, and trip invites after 30 days.",
            "Feedback links expire after 7, 14 or 30 days, as chosen by our staff.",
          ],
          title: "Short-lived data",
        },
      ],
    },
    {
      heading: "13. Your account, our app and your rights",
      subsections: [
        {
          list: [
            "We have an app for travellers. We open it trip by trip, and you need an invite from our team to see your trip.",
            "You sign in with a link we send to your email address.",
            "The app shows your own trip: the day plan, flights, hotels, your tour manager’s contact details, announcements, a checklist, and whether your passport, visa and ticket are ready. It does not show passport numbers, documents or prices.",
            "You can tick off checklist items and send feedback with photos. We store what you send.",
          ],
          title: "Our app for travellers",
        },
        {
          list: [
            "See your data: ask for a summary of the personal data we hold about you, how we use it and who we have shared it with.",
            "Correct it: ask us to correct, complete or update your data. You can change your name and phone number yourself in your account.",
            "Delete it: ask us to delete your data when it is no longer needed, unless the law requires us to keep it.",
            "Withdraw consent: see section 4.",
            "Complain: tell us if you are unhappy with how we handle your data. See section 14.",
            "Name someone: choose another person to use these rights for you if you die or cannot use them yourself.",
            "Some parts of the Act start later than others. You can already make these requests to us now.",
            "We will check who you are before we act on a request. We reply to privacy requests within 30 days.",
          ],
          title: "Your rights",
        },
        {
          list: [
            richText(
              "You can delete your Citius account yourself under ",
              accountDeletionLink,
              ". For security, you must have signed in within the last 10 minutes and type DELETE to confirm."
            ),
            "We then sign you out everywhere and delete your login, your profile, any passport details saved in it, your Sacred Bharat data, your access to your trips, the photos you sent with feedback from our app, and any parental consent you gave in the app.",
            "We keep bookings, payment records and invoices for at least 8 years because tax rules require it. They are no longer linked to your account, and we remove passport, ID and date of birth details from website bookings.",
            "We keep the comments you sent from our app, without your name. Records about you as a traveller belong to the trip and follow the periods in section 12.",
            "We keep a note that an account was deleted, without your name or email address.",
          ],
          title: "Deleting your account",
        },
      ],
    },
    {
      contact: {
        address: GRIEVANCE_CONTACT.address,
        email: GRIEVANCE_CONTACT.email,
        phone: GRIEVANCE_CONTACT.phone,
        team: GRIEVANCE_CONTACT.title,
      },
      heading: "14. Grievance Officer and contact",
      list: [
        "Our Grievance Officer answers privacy requests and complaints. Write, call or email using the details below.",
        "Please put “Privacy request” in the subject line, and add your booking reference if you have one.",
        "If you are not satisfied with our answer, you can complain to the Data Protection Board of India, as the Act allows.",
      ],
    },
    {
      heading: "15. Cookies and similar technologies",
      list: [
        "Sign-in cookies keep you signed in. Your account does not work without them.",
        "Your browser also stores your Citius Concierge conversation until you close the tab, your sacred places passport until you sign in, any change to it that is not saved to your account yet, and layout settings for our staff.",
        "We use Vercel Analytics and Speed Insights to count page views and measure speed. We do not use them on our feedback form or on the pages that open app invites and sign-in links.",
        "We do not use advertising cookies or tracking pixels.",
      ],
    },
    {
      heading: "16. Changes to this policy",
      list: [
        "We will update this policy when our services or the law change, and show the new date at the top. If a change affects how we use your data in an important way, we will say so clearly on this page.",
        richText("Our ", termsLink, " also apply to your booking."),
      ],
    },
  ],
  intro:
    "This policy explains what personal data we collect, why we use it, who we share it with, how long we keep it and how we protect it. It also explains your rights and how to use them.",
  lastUpdated: PRIVACY_POLICY_DATE,
  title: "Privacy Policy",
};
