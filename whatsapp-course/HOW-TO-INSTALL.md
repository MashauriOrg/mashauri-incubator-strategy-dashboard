# WhatsApp course automation: how to install (about 10 minutes)

File to paste: `signup_sheet_script_v3.gs` (in this folder).

1. Open the sheet "Strategy Dashboard Course - Sign-ups". Go to Extensions > Apps Script.
2. Select everything in Code.gs, delete it, paste in the new file, and press Save.
3. Near the top, check the settings. Put a backup person's email in `BACKUP_EMAILS` if you want someone else reminded when a message has not been posted.
4. In the function menu at the top, choose `setup` and press Run. Google asks for permission to send email and run timers. Allow it.
5. Deploy > Manage deployments > pencil icon > Version: New version > Deploy. The web address stays the same, so the sign-up page does not change.
6. In Zapier, switch off the Zap that emails new sign-ups, so that nobody gets two welcome emails.
7. Check that the Messages tab has the course messages in it (Day 0 to Day 8). On a fresh sheet it starts empty: paste them in from `course-messages.md`, one row per message. If a course day has no message, the morning email says so.
8. Reload the sheet. A new "Course" menu appears. Choose "Send me a test welcome email" to see what new sign-ups receive.

## What happens from then on

- **Someone signs up:** the row is added as before, and they get a welcome email with their start date and a "Join the WhatsApp group" button.
- **No run open:** they get an email saying the date is not set yet. The first morning after you add a new run to Cohorts (with a real group link), they are moved into it and emailed its link.
- **Friday before a run starts:** everyone in that run with nothing in "On course" gets a reminder with the link.
- **Every morning at about 07:00 (Madrid time):** if anything is due, you get one "Course today" email. It has one box per live group, with the group name, an "Open this group" button, the exact text to post, the voice note points, and a "Mark as posted" button. It also lists anyone in a run starting within 7 days who is not yet marked in "On course". Type AT or MAN there once you have checked.
- **10:00 (21:00 for the Sunday Day 0 welcome):** if a message is not marked as posted, a reminder goes to you and the backup person.

## The Messages tab

This tab is now the master copy of the course messages. Edit a message there and the next email uses the new text. If a day needs two messages (like Day 7), give them Order 1 and 2. If a message still contains a placeholder in square brackets, such as [DEADLINE], the email shows a warning.

## Adding a new run

This works the same as before. Create the WhatsApp group, then add one row to Cohorts with the name, start date (a Monday), last sign-up date, invite link and group name. A run counts only once its link starts with https://chat.whatsapp.com/.
