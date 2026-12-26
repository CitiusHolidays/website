# Office check-in: setup guide for directors

Office check-in lets staff press **Clock in** and **Clock out** in Citius Connect, and shows
managers who is in the office today. For now it only **records** the result. Nobody is ever
blocked from clocking in. The same text is sent to directors on WhatsApp.

## Office details (looked up on Google Maps, 5 November 2026)

| Office | Code | Address | Latitude | Longitude |
| --- | --- | --- | --- | --- |
| Thane | THN | 810, Capittal Tree, Pokhran Road No 2, Thane West 400606 | 19.2183687 | 72.9705434 |
| Bengaluru | BLR | Pachie's, 3C-982, 3rd Cross Road, Kalyan Nagar, Bengaluru 560043 | 13.0187393 | 77.6521613 |
| Kolkata | CCU | 207, The Chambers, 1865 Rajdanga Main Road, Kasba, Kolkata 700107 | 22.513929 | 88.3942969 |

The Thane pin is Google's "Capittal Tree sales office" listing for the building. The Kolkata pin
is the Citius Holidays listing. The Bengaluru pin is the Pachie's building. Confirm each with the
self-test in step 2.

## 1. Set up each office (about 10 minutes each, from anywhere)

In the menu, open **Me**, then **Office check-in**, and switch from **Today** to **Office setup**.

1. Press **Add office**, type the name and short code from the table, and add it.
2. Press **Edit** beside the office and fill in:
   - **What should we check?** Location
   - **Office location:** latitude, then longitude, from the table (`19.2183687, 72.9705434`)
   - **Radius (metres):** 150
   - **Mode:** Report only (leave it)
   - **Advanced settings:** **Accuracy limit (metres)** 75, **Time zone** Asia/Kolkata
   - **Reason for the change:** First setup
3. Press **Save**.
4. Press **Staff** beside the office, tick everyone who checks in there, and press
   **Save changes**.

## 2. Test it (at the office, 5 minutes)

- Press **Clock in** on your phone and allow location. The check should say **Pass**. Indoors
  it may say **Uncertain**, which is fine.
- If it says **Uncertain** or **Fail** and you're in the office, the page says what to change. Then
  press **Check again**. It repeats the check and keeps your clock-in time.
- If it keeps saying the location wasn't precise enough, precise location is probably off for the
  browser on that phone. The page then shows where to turn it on.
- If location is blocked (most often on a laptop whose Mac or Windows location setting is off for
  the browser), the page shows the steps to turn it on for that device.
- Press **Clock out**. Your time appears.
- Scroll to **Team today**. Your team is listed, and so are you, to look at only: your
  own record is reviewed by someone else.

## 3. Add the office internet (when IT replies)

Send IT this message:

> Hi, what is the public IP address of our office internet, and the backup line if we have one?
> Also, do people on the company VPN from home appear to come from the office internet?

When they reply, press **Edit** beside the office:

1. Change **What should we check?** to **Either one**.
2. Under **Office internet addresses**, add the IP address with the name "Main line". If IT said VPN
   users appear as the office, choose **Office, shared with VPN** under **Advanced settings**;
   otherwise leave **Office only**.
3. Write a reason and press **Save**.

## Each week

When someone's clock-in check doesn't pass, they are asked where they're working: **On tour**,
**Sales call** or **Work from home**. Their answer shows in **Team today** in place of
**Fail** or **Uncertain**, and when you open them. It is what they told us, not something the
system checked, and it doesn't approve the check-in.

**On tour** and **Sales call** also save where the person was when they answered. Open the
person and press **Open in Google Maps** to see the exact point, with the time and how accurate the
reading was. Those two answers can't be chosen without sharing a location; **Work from home** saves
none.

Once someone has answered, their check no longer says **Fail**: On tour and Sales call read
**Under review**, and Work from home reads **Not in office**. **Fail** or **Uncertain** means they
haven't said where they are.

Look at **Team today** for **Fail** or **Uncertain** (no answer given) and for answers you
didn't expect. Ask the person what happened, then use **Review**, **Correct times** or **Add a
session**. A result is a prompt to ask, not proof someone was absent.

Someone who works past midnight sees **Clock out now** for the day before, up to 16 hours after they
clocked in. After that, use **Correct times**.

After clocking out, anyone can press **Clock in again** the same day. To remove a wrong session,
open the person and press **Delete session**: Admin's delete removes it completely, and a
director's delete needs a reason, which is kept with a record of the deletion.

Don't switch **Mode** to **Enforce** without talking to the development team first.

Location is only asked for when someone presses Clock in or Clock out, or answers On tour or Sales
call. Only those two answers keep an exact location, visible to the person and the people
who oversee them. Full internet addresses are never stored, and records are deleted after 3 months.
