import { Link } from "react-router-dom";
// A committed copy of backend/app/email_image_placeholder.jpg — COUPLING: the
// help shows the exact picture a recipient gets for a deleted library image,
// so replace this file if the backend's placeholder art changes.
import emailImagePlaceholder from "../assets/email-image-placeholder.jpg";
import adminAssignedGifts from "../assets/help/admin-assigned-gifts.png";
import adminAssignedWishCards from "../assets/help/admin-assigned-wish-cards.png";
import adminCsvUpload from "../assets/help/admin-csv-upload.png";
import adminDashboard from "../assets/help/admin-dashboard.png";
import adminDeadlines from "../assets/help/admin-deadlines.png";
import adminDeliverySlips from "../assets/help/admin-delivery-slips.png";
import adminEmailCampaigns from "../assets/help/admin-email-campaigns.png";
import adminEmailImages from "../assets/help/admin-email-images.png";
import adminEmailTemplates from "../assets/help/admin-email-templates.png";
import adminEmailUnsubscribes from "../assets/help/admin-email-unsubscribes.png";
import adminEmails from "../assets/help/admin-emails.png";
import adminFamilies from "../assets/help/admin-families.png";
import adminFamilyThanks from "../assets/help/admin-family-thanks.png";
import adminInviteCodes from "../assets/help/admin-invite-codes.png";
import adminPackingSlips from "../assets/help/admin-packing-slips.png";
import adminPeople from "../assets/help/admin-people.png";
import adminReferrers from "../assets/help/admin-referrers.png";
import adminSponsorships from "../assets/help/admin-sponsorships.png";
import adminThankYou from "../assets/help/admin-thank-you.png";
import adminUsers from "../assets/help/admin-users.png";
import adminWishCards from "../assets/help/admin-wish-cards.png";
import adminWishReview from "../assets/help/admin-wish-review.png";
import adminWishes from "../assets/help/admin-wishes.png";
import adminZeffyPayments from "../assets/help/admin-zeffy-payments.png";
import { HelpImage } from "../components/HelpImage";
import { HelpPage } from "../components/HelpPage";
import { ROLE_HOME, ROUTES } from "../lib/routes";

/**
 * Admin guide: page-by-page walkthrough of the admin area.
 * Each section id matches its screenshot slug in src/assets/help/.
 */
export default function HelpAdmin() {
  return (
    <HelpPage
      backTo={ROLE_HOME.admin}
      title="Admin Guide"
      intro={
        <p>
          You run the whole event from this area: referrers and their families, the wish review queue, gift assignments, sponsorships,
          deadlines, payments, and the people who use the app. This guide walks through every page. Use the links on the left to jump
          around.
        </p>
      }
      sections={[
        {
          id: "dashboard",
          title: "Your dashboard",
          body: (
            <>
              <p>
                The dashboard greets you by name and does two things: it surfaces work that is waiting on you, and it gives you one-click
                access to the pages you use most.
              </p>
              <HelpImage
                src={adminDashboard}
                alt="The admin dashboard with a queue alert and a grid of tiles"
                caption="Queue alerts appear at the top. Your tiles sit below."
              />
              <h3>Queue alerts</h3>
              <p>
                A banner appears when work is waiting on you — families awaiting your wish approval, Zeffy payments waiting for a match, or
                new unread emails in the inbox — and it links straight to where the work is. When there's nothing waiting, the banner is
                gone.
              </p>
              <h3>Dashboard tiles</h3>
              <p>
                The tile grid is your personal workspace. Drag a tile and the grid makes room as you go — the tile moves to its new spot
                while you drag and the others slide out of the way, so you can see exactly where it will land. Release to drop it, or focus
                a tile and use the left and right arrow keys to nudge it one step at a time. Click the small gear button above the tiles to
                open the tile menu, check or uncheck tiles to show or hide them, and use Reset to bring back the default tiles and order.
                Your choices are saved on this device, so each admin builds their own layout on their own computer.
              </p>
              <p>
                On any page that loads data, a small refresh button sits in the top right. Click it to reload that page's data without
                reloading the page.
              </p>
            </>
          ),
        },
        {
          id: "wish-review",
          title: "Wish review",
          body: (
            <>
              <p>
                Every family that wants donors to see its wish list passes through you here. A family appears in the queue after its
                referrer approves the wishes, so what you are reviewing is the final version the family and its referrer agree on.
              </p>
              <HelpImage
                src={adminWishReview}
                alt="The wish review queue with one family row and View, Approve, and Reject buttons"
                caption="Each row is one family waiting for you. View, Approve, and Reject live in the Actions column."
              />
              <h3>Working the queue</h3>
              <ul>
                <li>
                  <strong>View</strong> opens the family's people and wishes so you can check sizes, ages, and descriptions.
                </li>
                <li>
                  <strong>Approve</strong> publishes the family to the public family list, where donors can find it and sponsor it.
                </li>
                <li>
                  <strong>Reject</strong> sends the wishes back to the referrer with a reason they can see, so they can fix the list with
                  the family and resubmit.
                </li>
              </ul>
              <p>
                Approval also unlocks the family's packing slip, so approved families are ready for shopping and delivery from that moment.
              </p>
            </>
          ),
        },
        {
          id: "referrers",
          title: "Referrers",
          body: (
            <>
              <p>
                Referrers are the people who bring families into the program: pastors, social workers, teachers, neighbors. This page is
                where you create them and watch their progress.
              </p>
              <HelpImage
                src={adminReferrers}
                alt="The manage referrers page with an Active and Deleted tab, a table of referrers, and Add referrer button"
                caption="Each referrer shows how many of their family slots they have used."
              />
              <h3>Adding a referrer</h3>
              <ul>
                <li>
                  <strong>Invite referrers</strong> generates a one-time invite code the new referrer enters to create their login, and can
                  email it to them right away. Referrers who register with a code that is not locked to their email show up here with
                  Approve and Reject buttons until you confirm them. <strong>Inviting via email is the recommended path</strong>
                </li>
                <li>
                  <strong>+ Add referrer</strong> creates the referrer profile right away, approved, with its family invite code generated.
                  It does not create a login.
                </li>
                <li>
                  To give a referrer a login directly, use <strong>+ Add user</strong> on the Manage Users page and link the login to the
                  referrer.
                </li>
              </ul>
              <h3>The table</h3>
              <p>
                The Family limit column shows each referrer's used families over their cap (for example 8/10). <strong>Manage</strong> opens
                that referrer's families, <strong>Edit</strong> changes their details and limit, and the overflow menu (three dots) holds
                send email, reset sent emails, and delete. The Deleted tab lists removed referrers, and a Restore button on each row brings
                one back.
              </p>
            </>
          ),
        },
        {
          id: "families",
          title: "Families",
          body: (
            <>
              <p>
                Every family in the program, from every referrer, in one searchable table. This is the page to open when you need to find a
                family fast or check how far along it is.
              </p>
              <HelpImage
                src={adminFamilies}
                alt="The manage families page with search and filter controls and a table of families"
                caption="Each row shows the family's display ID, wish, contact, and referrer."
              />
              <h3>Finding a family</h3>
              <p>
                Search across all fields — the search box also matches each family's people by name, role, and note — or narrow the table
                with the filters: verification status, wish approval status, cash-only status, delivery method (including unset), delivery
                person (a specific person, or whether they have one at all), whether the family has been handed off, and a minimum or
                maximum number of people. The Handed Off column header also filters by a handed-off date range. The Delivery Method column
                header also sorts the list alphabetically by method, the Delivery Person column header sorts alphabetically by person, and
                the Address column header sorts by address. The family name, family wish, contact, phone, and address columns each have
                their own filter box too. Row colors track wish review: a green row is fully approved and visible to donors, and a yellow
                row cleared its referrer and is waiting on you.
              </p>
              <h3>Working with a family</h3>
              <ul>
                <li>
                  <strong>Manage</strong> opens the family's people and wishes.
                </li>
                <li>
                  <strong>Edit</strong> updates the family profile (name, contact, address, phone, bio, family wish) and its{" "}
                  <strong>Delivery Person</strong> select, <strong>Delivery Method</strong>, and delivery date and time.
                </li>
                <li>
                  Check several rows and use <strong>Assign delivery person</strong> in the bulk actions bar to hand a whole selection to
                  one driver in a single step — pick <strong>No delivery person assigned</strong> there to take the driver back off all of
                  them. One driver can cover many families. The delivery person can be an admin, referrer, purchaser, or delivery user;
                  admins, purchasers, and delivery people see their assigned families on the Delivery dashboard, while referrers do not.
                </li>
                <li>
                  Check several rows and use <strong>Set delivery method</strong> in the bulk actions bar to give a whole selection the same
                  method in a single step — pick <strong>No delivery method</strong> there to take the method back off all of them.
                </li>
                <li>
                  Check several rows and use <strong>Mark handed off</strong> in the bulk actions bar to stamp one handed-off time on a
                  whole selection at once — it starts at the current time, so change it first if the handoff happened earlier. Use
                  <strong> Clear</strong> there to take the hand-off time back off all of them.
                </li>
                <li>
                  Check several rows and use <strong>Print delivery slips</strong> or <strong>Print packing slips</strong> in the bulk
                  actions bar to open the slip pages for just that selection, ready to print. Unverified families are left off the slips, as
                  with the single-family actions.
                </li>
                <li>
                  <strong>Delivery Method</strong> tells the driver how the family gets their gifts — choose <strong>Pickup</strong>,{" "}
                  <strong>Delivery</strong>, or <strong>Other</strong>. It shows on the family's delivery slip and on the driver's dashboard
                  card. Both it and the Delivery Person column are hidden in the table by default; the Table settings menu shows them.
                  Admins, purchasers, and delivery people see it on their delivery dashboard; referrers do not.
                </li>
                <li>
                  <strong>Delivery Date</strong> and <strong>Delivery Time</strong> (morning, afternoon, or evening) set when the family
                  receives their gifts. Families and referrers never see them — they appear on the delivery slip and the driver's dashboard
                  card, and as hidden-by-default table columns. Leave either blank to clear it. The table headers sort by date and time (the
                  date header also filters by a date range), the filter bar narrows by delivery time, and the bulk actions bar sets one
                  schedule on a whole selection at once.
                </li>
                <li>
                  The overflow menu (three dots) holds send email, view the packing and delivery slips, unapprove, fully approve, and
                  delete. The Deleted tab lists removed families, and a Restore button on each row brings one back.
                </li>
              </ul>
            </>
          ),
        },
        {
          id: "people",
          title: "People",
          body: (
            <>
              <p>
                People are the individual members of every family, each with their own wishes. This page lists everyone in the program so
                you can spot problems across families, such as a missing age or a wish that is too expensive.
              </p>
              <HelpImage
                src={adminPeople}
                alt="The manage people page with a table of people, their wishes, and their family"
                caption="The Wishes column shows practical and fun wishes together."
              />
              <p>
                Filter by family, name, wish text, or an age range. <strong>+ Add person</strong> adds a member to a family, and{" "}
                <strong>Edit</strong> opens a person's details and wishes. The Deleted tab shows removed people you can restore.
              </p>
            </>
          ),
        },
        {
          id: "wishes",
          title: "Wishes",
          body: (
            <>
              <p>
                Wishes is the full list of every request in the program, one row per wish, across all families. It is the best place to see
                the shopping workload at a glance. Wishes from families where a donor promised to bring the gift (a gift commitment on the
                family) are hidden from this list by default — the <strong>Sponsorship</strong> filter above the table opens on{" "}
                <strong>Needs a gift</strong>: every wish with no gift commitment, so unsponsored and cash-sponsored families both stay
                visible. The other options switch to unsponsored wishes only, wishes from sponsored families, one sponsor's families, or
                sponsored and unsponsored together, and <strong>Sponsorship type</strong>
                narrows to gift or cash commitments (naming a type always means sponsored families). The <strong>Sponsored</strong> column
                (hidden by default) marks each sponsored wish with a linked gift 🎁 or cash 💰 icon that opens the sponsorship.
              </p>
              <p>
                Can't find a wish? <strong>Show all wishes</strong> in the page header puts every filter back to its default and opens the
                Sponsorship filter to sponsored and unsponsored families together — usually the reason a wish looked missing, since the list
                starts out showing wishes with no gift commitment. It leaves your column sort and table settings alone, and it disappears
                once the list is showing everything. <strong>Clear filters</strong> in the filter box does the same reset but puts
                Sponsorship back on <strong>Needs a gift</strong>.
              </p>
              <HelpImage
                src={adminWishes}
                alt="The manage wishes page with type badges, a size column, and the bulk actions bar"
                caption="Type badges mark each wish as family, adult, practical, or fun."
              />
              <h3>Reading a row</h3>
              <p>
                The type badge tells you who the wish is for: a whole-family wish, an adult's wish, or a child's practical or fun wish. The
                Size column carries the details a shopper needs. The Purchased column fills in as purchasers buy gifts, and Assigned to
                shows which purchaser owns the wish. Rows tinted soft green have a received date. From a row you can mark a gift purchased
                yourself — you don't have to wait on the purchaser to mark their own gift. Marking wishes purchased — from a row or in a
                batch — claims unassigned ones for you and asks before taking ones someone else holds, so the purchase and the wish's owner
                agree; declining still records the purchase and leaves the wish with its assignee. Unmarking a gift marked by mistake takes
                a confirm prompt. The row's ⋮ menu also marks the wish's card printed or unprinted (the sheet page does the same for a whole
                print).
              </p>
              <p>
                Also hidden by default: <strong>Color</strong> (usually already in the description text), <strong>Printed</strong> (when the
                wish's card was last marked printed — sortable, with a date-range filter in the header), <strong>Cash Only</strong>{" "}
                (shopping has started, so the family accepts cash sponsorships only), <strong>Sponsored</strong> (the family has an active
                sponsorship), and <strong>Family Approval</strong> (where the family is in the approval flow: entering wishes, waiting on
                the referrer, waiting on the admin, or fully approved). Toggle them on from the Table settings menu, and use the matching
                filters above the table to narrow the list. The <strong>Printed</strong> filter narrows the list to cards that were — or
                were not yet — printed, a quick way to see what's left to print before a card run. The <strong>Received</strong> filter
                narrows the list to wishes that have — or have not yet — been marked received.
              </p>
              <h3>Batch actions</h3>
              <p>
                Check the boxes next to several wishes, then click <strong>Batch assign</strong> to give them all to one purchaser in a
                single step. Use it when you are assigning a whole family's list to one person. If any of the checked wishes are already
                assigned, a prompt confirms before they're re-assigned. <strong>Mark received</strong> stamps the checked wishes with a
                received date — the form is pre-filled with today, so change it to record a day that has already passed, or hit
                <strong>Clear</strong> to empty it, which clears the received date off the checked wishes. It sets the received date and
                nothing else: a gift that arrived without a purchase on file can be marked received on its own. Next to it,
                <strong>Print wish cards</strong> prints cards for just the checked wishes — assigned or not — when you want a card for a
                specific gift. <strong>Mark unprinted</strong> clears the print date off the checked wishes when you want to redo a card
                run.
              </p>
            </>
          ),
        },
        {
          id: "wish-cards",
          title: "Blank wish cards",
          body: (
            <>
              <p>Some wishes arrive without their cards, or the cards get damaged. The blank wish card page exists for those moments.</p>
              <HelpImage
                src={adminWishCards}
                alt="The blank wish cards page showing printable person cards and a family wish card with a print layout dropdown and a Print button"
                caption="Set how many person and family cards you need, then print."
              />
              <p>
                Choose how many person cards and family cards to print. Each person card has lines for name, age, wish type, wish, size, and
                color; the family card holds the whole-household wish. Fill the cards in by hand and attach each card to its gift. Check{" "}
                <strong>Include purchase info</strong> to add a purchased-where and purchaser-note line to every card for handwriting. The{" "}
                <strong>Print layout</strong> dropdown next to the Print button offers full-size cards, or smaller ones that fit more per
                page.
              </p>
            </>
          ),
        },
        {
          id: "assignments",
          title: "Assigning gifts, packing, and delivery",
          body: (
            <>
              <p>Once a family is approved, its wishes need shoppers and a delivery person. Three pages cover that chain.</p>
              <h3>Assigned gifts</h3>
              <HelpImage
                src={adminAssignedGifts}
                alt="The assigned gifts page with a table of wishes and Mark purchased, Print wish cards, and Print all assigned buttons"
                caption="The wishes assigned to you, with each gift's purchased status."
              />
              <p>
                This page lists the wishes assigned to you personally: for when you shop for a family yourself. Mark a gift purchased from
                its row, or select several rows and use the <strong>Mark purchased</strong> button in the bulk actions bar above the list.
                The batch form's Received At field starts empty, which clears those wishes' received dates — it confirms first when one of
                them already has a date. Marked the wrong one? The row's button becomes <strong>Unmark purchased</strong> — confirm, and the
                purchase details are cleared (your note is kept). When the gifts turn up, check the rows and use{" "}
                <strong>Mark received</strong> in the bulk actions bar to stamp them all with a received date at once — pre-filled with
                today, and changeable to back-date or clearable with <strong>Clear</strong> if you marked the wrong ones. That leaves the
                purchase details alone, so a gift you never marked bought can still be marked received. To hand wishes to a purchaser
                instead, use the Manage Wishes page: assign one wish from its row, or check several and use <strong>Batch assign</strong> in
                the bulk actions bar above the list. As gifts get bought, the Purchased column fills in with the date; the
                where-it-was-bought detail lives in the Purchased Where column, which is hidden by default. Rows tinted soft green have a
                received date. The <strong>Received</strong> filter above the table narrows the list to wishes that have — or have not yet —
                been marked received.
              </p>
              <h3>Wish cards</h3>
              <HelpImage
                src={adminAssignedWishCards}
                alt="The wish cards page: a grid of printable cards, one per assigned wish, each showing the wish's ID, a print layout dropdown, and a Print button"
                caption="One card per assigned gift — the ID, who it is for, and exactly what to buy."
              />
              <p>
                When you buy the gifts on this list, print the <strong>My Wish Cards</strong> sheet — the{" "}
                <strong>Print all assigned</strong> button at the top of the page, or the card on your dashboard. It has one card per gift
                you are assigned, grouped by family in the list's default order. Print only a few instead: the row's ⋮ menu has{" "}
                <strong>Print wish card</strong> for a single gift, and the <strong>Print wish cards</strong> button in the bulk actions bar
                above the list prints just the checked rows. Print the sheet and attach each card to the gift you buy for it. The big number
                on the card is the wish's ID — the person's ID plus a letter for the wish type (family wishes end in -F). The{" "}
                <strong>Print layout</strong> dropdown next to the Print button chooses the sheet's density — full-size cards, or smaller
                ones that fit more per page. Check <strong>Include purchase info</strong> to add a purchased-where and purchaser-note line
                to every card — filled in where the wish already has them, blank otherwise so you can write them in while shopping and enter
                them on the site later.
              </p>
              <p>
                <strong>Hide wish details</strong> prints the cards the other way round: each keeps its ID, the person's name and role, and
                their age, but leaves off the wish type word and what was wished for. That is the final print — the card goes on the wrapped
                gift and the wish stays a surprise, so nothing has to be cut off by hand. The ID's final letter still tells you which wish
                slot the gift fills. It works on the pre-printed overlay too, leaving the shop card's wish line blank.
              </p>
              <p>
                The sheet tracks when its cards were printed. After the print dialog closes — the Print button, or Ctrl+P — a popup asks{" "}
                <strong>Printed these cards?</strong>; confirming stamps a print date on every wish on the sheet (printing again updates it
                to the newer date). Cancel the popup if you didn't print, and clear a stamp any time with <strong>Mark unprinted</strong> on
                the sheet (shown when a card is marked), <strong>Mark printed</strong> / <strong>Mark unprinted</strong> in a row's ⋮ menu,
                or the <strong>Mark printed</strong> / <strong>Mark unprinted</strong> buttons over a checked selection. The list's{" "}
                <strong>Printed</strong> column (hidden by default — the Table settings menu shows it) carries the date, and you can sort by
                it and filter a date range in its header; the <strong>Printed</strong> filter above the table narrows the list to printed or
                not-yet-printed cards.
              </p>
              <h3>Packing slips</h3>
              <HelpImage
                src={adminPackingSlips}
                alt="Printable packing slip checklists, one per family with a tick box on the left of every gift"
                caption="The family wish leads, then one line per gift with a box to tick."
              />
              <p>
                Packing slips are print-ready checklists with one per approved family: the family's display ID, then the family wish as the
                first line and a line for every gift, each with a box on the left to tick as it goes in the bag. Every line is labelled with
                the gift's ID — the family wish is <strong>F</strong>, and a person's wishes are their position plus a letter (A practical,
                B fun, X adult), the same IDs the wish cards use. The family's name and address stay off the paper. The{" "}
                <strong>Slip size</strong> dropdown chooses Compact (as many families as fit on each landscape page, with a gap between
                slips so they cut apart cleanly) or Full (one family per page, in larger type). Use the Print button in the top right; print
                never splits a family's slip across pages.
              </p>
              <h3>Delivery slips</h3>
              <HelpImage
                src={adminDeliverySlips}
                alt="Printable delivery slips with a family's display ID, address, contact, and phone"
                caption="Delivery slips give the driver everything needed to reach the family."
              />
              <p>
                Delivery slips are print-ready cards with each family's display ID, family name, total gift count, address, contact, phone,
                and — when an admin has set one — the delivery method and delivery date and time. The scope bar at the top picks who the
                slips are for: everyone, all assigned families, one specific delivery person, or the unassigned families. Assigning the
                families to that person happens on Manage Families — see Families above. The <strong>Slip size</strong> dropdown chooses
                Compact (several slips per page) or Full (one family per page, filling the page).
              </p>
            </>
          ),
        },
        {
          id: "sponsorships",
          title: "Sponsorships",
          body: (
            <>
              <p>
                This page lists every sponsorship in the program: who sponsored which family, what they committed to, and where the payment
                stands. Sponsorships you make yourself land here too.
              </p>
              <p>The tile is hidden on your dashboard by default — the gear button above the tiles turns it back on.</p>
              <HelpImage
                src={adminSponsorships}
                alt="The sponsorships page with a table of donor name, family, commitment, status, and actions"
                caption="Status shows the payment state: awaiting payment, active, fulfilled, or cancelled with its date."
              />
              <h3>What the statuses mean</h3>
              <ul>
                <li>
                  <strong>Awaiting payment</strong>: a cash sponsorship with an open payment window.
                </li>
                <li>
                  <strong>Active</strong>: the sponsorship is committed and in motion — including a cash one still awaiting payment.
                </li>
                <li>
                  <strong>Fulfilled</strong>: the gifts / money have been delivered and the sponsorship is complete.
                </li>
                <li>
                  <strong>Cancelled</strong>: the sponsorship was cancelled, with the date. Restoring an unpaid cash sponsorship reopens it
                  with a fresh payment window.
                </li>
              </ul>
              <p>A paid sponsorship is final: once the payment lands, it stays attached to the family.</p>
              <p>
                You fulfill a sponsorship from this list with the row's <strong>Mark fulfilled</strong> button, or from its own page (the
                row's <strong>View</strong> link) — including one you sponsored yourself. Fulfilling a <strong>gift</strong> sponsorship
                also marks the family's wishes as received — the ones without a received date yet, so a date you recorded yourself is kept.
                Cash sponsorships are money and touch no wishes.
              </p>
              <p>
                A cash sponsorship can only be fulfilled once its payment is recorded, so the button stays greyed out until then. Marking a
                sponsorship fulfilled cannot be undone.
              </p>
              <p>
                If a sponsorship was recorded under the wrong donor, the row's <strong>Change donor</strong> button moves it to another
                donor — pick the new donor, then confirm the warning. The new donor sees the sponsorship (and, for an unpaid cash one, its
                payment cart); the previous donor no longer does, and thank-you attribution follows the new donor. Only do this when the
                sponsorship really belongs to someone else; moving it back is the only undo.
              </p>
              <p>
                When a sponsorship is cancelled, the org address gets a <strong>Sponsorship cancelled</strong> email naming the family and
                the donor, so an opening is noticed without watching this page. Cancelling your own work sends nothing — you already know.
              </p>
              <h3>Finding a sponsorship</h3>
              <p>
                Search by donor name, donor email or family name, and use the status filter to narrow the list to one state — active,
                fulfilled or cancelled. The filter starts on <strong>All</strong>, which is the only view showing every sponsorship: a
                fulfilled one is no longer counted as active.
              </p>
              <p>
                Click a column heading to sort the list by it, click again to reverse the direction, and a third time to drop the sort and
                go back to newest first. Like the filters, the sort is saved — it survives a reload.
              </p>
            </>
          ),
        },
        {
          id: "thank-you",
          title: "Thank-You Emails",
          body: (
            <>
              <p>
                After an event, this page collects everyone who is owed a personal thank-you: sponsors whose sponsorships were fulfilled
                since Nov 1, 2026, plus the people who gave through the general donation link since then. Each donor appears once, even if
                they did both.
              </p>
              <HelpImage
                src={adminThankYou}
                alt="The thank-you emails page with one unthanked sponsor row and one thanked general-donor row"
                caption="One row per donor, with source chips and the thanked state."
              />
              <h3>Reading a row</h3>
              <ul>
                <li>
                  <strong>Source</strong> shows which side the donor is on: a sponsorship chip, a general chip, or both.
                </li>
                <li>
                  <strong>Sponsorships</strong> lists how many are fulfilled and the families sponsored, with the most recent fulfillment
                  date.
                </li>
                <li>
                  <strong>General Donations</strong> shows the payment count, the total given, and the newest donation date — including a
                  general donation paid on the sponsorship form by mistake, since anything not matched to a sponsorship lands here. (A donor
                  with no email on the payment can't be listed — check the campaigns in the Zeffy dashboard for those.)
                </li>
                <li>
                  <strong>Latest Activity</strong> (hidden by default — toggle it on from the Table settings menu) shows the donor's most
                  recent gift or fulfillment across both sides. The list is newest-first by default, so the donors you most recently owe a
                  thank-you lead.
                </li>
                <li>
                  <strong>Thanked</strong> shows when the donor was marked thanked, and by whom. Unthanked donors read “Not thanked”.
                </li>
              </ul>
              <h3>Drafting a thank-you</h3>
              <p>
                Click <strong>Draft email</strong> on a row: the composer opens pre-filled with the donor's address, a subject, and a
                personalized message confirming their sponsorship (without naming the family) or the total of their general donations. Edit
                anything you like, then send — a successful send marks the donor thanked automatically, so the list keeps track for you.
              </p>
              <p>
                This is the org's own thank-you, and it says nothing about any family. A family's note and photos go out separately, per
                family, from the <strong>Family Thank-Yous</strong> tab on this page — send this one first, then forward the family's thanks
                whenever they get around to sharing it.
              </p>
              <h3>Out-of-band thanking</h3>
              <p>
                If you thank someone outside the app — in person, by phone, or from your own email client — use{" "}
                <strong>Mark thanked</strong> on their row so the list stays honest. <strong>Mark unthanked</strong> clears the mark (a
                correction).
              </p>
              <h3>Finding a donor</h3>
              <p>
                The list is newest-first by default. Search by donor email, name, or a sponsored family name, filter by thanked state and
                source, and click a column header to sort — all to work through what's left.
              </p>
            </>
          ),
        },
        {
          id: "family-thanks",
          title: "Family Thank-Yous",
          body: (
            <>
              <p>
                Every family that has shared a thank-you — a note, photos, or both. Each one forwards to its own sponsor as a separate
                email, so a family that shares weeks after the event still reaches its donor. The org's own thank-yous live on the{" "}
                <strong>Donors</strong> tab and are sent first; this tab is the follow-up.
              </p>
              <HelpImage
                src={adminFamilyThanks}
                alt="The Family Thank-Yous tab with a sponsored family that shared a note and a photo, owing a forward"
                caption="One row per family, with its sponsor and what it shared."
              />
              <h3>Reading a row</h3>
              <ul>
                <li>
                  <strong>Family</strong> names the family and its public ID — the same “Family #…” number the family saw on its wish cards,
                  which is what the forward's subject uses.
                </li>
                <li>
                  <strong>Sponsor</strong> is the family's current sponsor, from its active sponsorship. A family whose gifts were covered
                  by general donations has no sponsor on file; it reads “No sponsor on file” and still forwards — you type the recipient.
                </li>
                <li>
                  <strong>Shared</strong> counts the family's photos and flags its note, with the date of the newest material — the latest
                  upload, or the note's last edit.
                </li>
                <li>
                  <strong>Forwarded</strong> shows when the forward went out, or “Owes a forward”. A family that adds a photo or edits its
                  note after you forwarded reappears here as owing again — the queue compares material times against the forward rather than
                  being reset by hand.
                </li>
              </ul>
              <h3>Forwarding a thank-you</h3>
              <p>
                Click <strong>Forward</strong> on a row: the composer opens pre-filled with the sponsor's address (when there is one), a
                subject naming the family by its ID, and a message carrying the family's own note followed by its pictures. The family's
                name never appears in the message — only the ID. Edit anything you like, then send; a successful send marks the family
                forwarded.
              </p>
              <p>
                With no sponsor on file the recipient starts blank. Forward to whoever the gift came from — a large general donor, say — and
                the composer accepts any address you type.
              </p>
              <h3>Out-of-band forwarding</h3>
              <p>
                If you forward a family's thanks from your own email client, use <strong>Mark forwarded</strong> on the row so the queue
                stays honest. <strong>Mark unforwarded</strong> clears the mark and brings the family back.
              </p>
              <h3>The dashboard banner</h3>
              <p>
                While any family owes a forward, the admin dashboard shows a banner counting them and linking to this tab. It stays until
                the work is done — clicking it does not clear it.
              </p>
            </>
          ),
        },
        {
          id: "deadlines",
          title: "Event deadlines",
          body: (
            <>
              <p>
                Deadlines keep the event on its clock. They show up as banners across the app, and in enforced mode they move work forward
                automatically.
              </p>
              <HelpImage
                src={adminDeadlines}
                alt="The event deadlines page with an add deadline form and a table of scheduled deadlines"
                caption="Add a deadline with a type, label, due date, and mode."
              />
              <h3>The three types</h3>
              <ul>
                <li>
                  <strong>Family information</strong>: the date families should finish their profiles. Enforced mode auto-submits
                  unsubmitted families to their referrer's queue.
                </li>
                <li>
                  <strong>Referrer review</strong>: the date referrers should finish reviewing wishes. Enforced mode auto-promotes submitted
                  families to admin review.
                </li>
                <li>
                  <strong>Gift drop-off</strong>: the date donors stop being able to start gift sponsorships. Enforced mode blocks new gift
                  sponsorships.
                </li>
              </ul>
              <h3>Display and enforced</h3>
              <p>
                <strong>Display only</strong> and <strong>Enforced</strong> show a banner with your label across the app. An enforced
                deadline's automatic action kicks in at 1:00 AM Pacific on the day after its due date; the banner's deadline day itself
                stays in effect through the end of that day. A deadline with no due date is inert. Reminder emails are not a deadline mode —
                schedule an email campaign instead; it targets roles and state groups and sends at an exact time.
              </p>
            </>
          ),
        },
        {
          id: "users",
          title: "Users and invite codes",
          body: (
            <>
              <p>
                Two pages manage who can sign in: Manage Users handles every login, and Invite Codes holds the one-time codes you email to
                new referrers.
              </p>
              <h3>Manage Users</h3>
              <HelpImage
                src={adminUsers}
                alt="The manage users page with a table of email, display name, role, and actions"
                caption="Create and edit any user, in any role."
              />
              <p>
                Use <strong>+ Add user</strong> to create a login for any role: admin, referrer, family, purchaser, or delivery. The table
                shows each user's role badge and what they are linked to (a family or a referrer). Filter by role, search by email or name,
                and use the Active and Deleted tabs to hide or recover users.
              </p>
              <h3>Invite codes</h3>
              <HelpImage
                src={adminInviteCodes}
                alt="The invite codes page with a table of codes, family limits, locked emails, and redemption status"
                caption="Email-locked codes auto-approve the new referrer. Unlocked codes wait for your approval."
              />
              <p>
                These are the one-time codes behind <strong>Invite referrers</strong>: each invite email carries a code the new referrer
                enters to create their account. Families use different codes: each referrer shares their own family invite code, which you
                can see in the Referrers table. Each code carries the new referrer's family limit. A code locked to a specific email can
                only be redeemed by that email, and the referrer is auto-approved when the code is redeemed. An unlocked code lands the
                referrer in your Referrers list with Approve and Reject buttons, waiting for your confirmation.
              </p>
              <p>
                Use the checkboxes to see redeemed, unredeemed, or expired codes. <strong>Extend</strong> re-arms a lapsed or revoked code
                with the same code text, and <strong>Revoke</strong> expires a code immediately. For a locked code,{" "}
                <strong>Send reminder</strong> re-arms it if it has lapsed and re-sends the invite email (code and Get Started link) to its
                locked address.
              </p>
            </>
          ),
        },
        {
          id: "emails",
          title: "Email log, inbox, campaigns, images, templates, and unsubscribes",
          body: (
            <>
              <p>
                The app sends its own emails: invite links, verification notices, payment requests, and confirmations. The Emails page has
                six tabs: the log of every send attempt, the <strong>received inbox</strong> for email sent <em>to</em> the org address,
                batch <strong>campaigns</strong>, the <strong>image library</strong> your composed emails draw pictures from, an example of
                every <strong>email template</strong>, and the <strong>unsubscribes</strong> blocklist.
              </p>
              <h3>Sent emails</h3>
              <HelpImage
                src={adminEmails}
                alt="The Emails page on its Sent tab, with a table of recipient, kind, status, sender, sent time, and a View action"
                caption="Every email the app has sent, newest first."
              />
              <p>
                Search by recipient email, filter by kind or status, and use <strong>+ Compose</strong> to send a one-off email from inside
                the app — the compose form offers optional <strong>Cc</strong> and <strong>Bcc</strong> fields, and a send is blocked (with
                the matching address named) if anyone in To, Cc, or Bcc has unsubscribed. Emails with a Cc or Bcc carry an "enter your
                email" unsubscribe link, since one shared footer can't carry a per-recipient link. Click <strong>View</strong> on a row to
                see the recipient and envelope in the app's branded style — custom messages also keep their subject and body. Emails built
                from a template link straight to an example of it on the <strong>Templates</strong> tab, and campaign sends point at the{" "}
                <strong>Campaigns</strong> tab. Rows marked Reset were cleared by an admin and no longer count toward invite limits.
              </p>
              <h3>Received inbox</h3>
              <p>
                Emails sent to the org address show up here — the app mirrors the mailbox in the background, and your dashboard banner
                counts the unread ones. Unread rows carry a dot; opening an email marks it read (and you can flip it back with{" "}
                <strong>Mark as unread</strong>). Search by sender or subject, or filter by read state. Inside an email,{" "}
                <strong>Reply</strong> opens a composer addressed to the sender — the reply goes out from the app's address and lands in the
                sender's original email thread, and the row then shows when it was replied. Only the plain-text version of an incoming email
                is shown; rich HTML formatting is stored but never rendered.
              </p>
              <h3>Email campaigns</h3>
              <HelpImage
                src={adminEmailCampaigns}
                alt="The Emails page on its Campaigns tab, with a table of subject, roles, state groups, progress, status, scheduled time, and created time"
                caption="A campaign delivers one recipient at a time until it finishes or is canceled."
              />
              <p>
                When one message should reach many people at once — every donor, every referrer, the families that haven't submitted for
                review, a list of addresses — use a campaign instead of composing one email at a time. <strong>+ New campaign</strong> opens
                a dialog where you pick the roles to include, the state groups to include (accounts matching a review or sponsorship state),
                and add any extra addresses by hand; before you commit, it counts who will be emailed and previews the email in the app's
                branded style. You can also pick a send time so the emails go out later — the exact recipients are finalized when it sends,
                so a state group matches who is in that state then — or <strong>Save as draft</strong>, which won't send anything until you
                open the draft and send it. The emails go out slowly, one at a time over the following minutes, so a bulk send doesn't look
                like spam.
              </p>
              <p>
                Open a campaign any time to see its message and a recipient-by-recipient record of who got it. A draft stores the people you
                picked without sending anything, and while it is still a draft it can be edited or deleted. A campaign's recipient list
                finalizes when it sends — a state group matches who is in that state then — at the moment you press{" "}
                <strong>Send now</strong> (or save &amp; schedule) if it has no send time, or at its send time if it is scheduled.{" "}
                <strong>Send now</strong> on a scheduled campaign clears the time so it finalizes and sends as soon as possible. Un-sent
                recipients can still be skipped:
                <strong>Cancel campaign</strong> stops the delivery where it is, and everyone not yet emailed is marked canceled.
                Unsubscribed addresses are never emailed — they show as Failed in the recipient list.
              </p>
              <h3>Images in emails</h3>
              <HelpImage
                src={adminEmailImages}
                alt="The Emails page on its Images tab, showing the uploaded pictures as cards with their names, sizes, and Rename and Delete actions"
                caption="The picture library every composed email draws on."
              />
              <p>
                A message you write — a one-off email, a reply, or a campaign — can carry a picture. <strong>+ Insert image</strong> under
                the message box opens the library; pick a picture and it drops into your message at the cursor, and the preview shows it
                where the recipient will see it. Uploading is right there too — it asks for the picture's name as you go — so a photo you
                just took of the dropoff location can go straight into the email about it.
              </p>
              <p>
                The <strong>Images</strong> tab manages the library itself: upload, rename, and delete. Uploading asks for the name before
                it stores anything, and the name matters — it becomes the picture's description in the email, which is what a recipient
                reads when their mail client blocks images by default, so "Dropoff at the blue house on Main" beats "IMG_2043". A stored
                picture can be renamed from its card at any time. Deleting removes a picture for good: it leaves the library, and an email
                already using it shows a friendly placeholder instead — a copy a recipient already opened may linger in their mail app's
                cache, though. Pictures are hosted on our site and fetched when the email is opened, so keep them reasonably sized — large
                photos are resized on upload.
              </p>
              <p>
                Thank-you photos families share from their dashboard land here too, chipped with the family's name so you can tell whose
                they are — you can rename or remove one here just like your own uploads. Family photos also carry consent chips: “Sponsor
                OK” when the family agreed to private forwarding to their sponsor, and “Public use OK” when they separately opted into
                public use (families can change that public-use choice from their dashboard). They usually forward to their sponsor from the{" "}
                <strong>Family Thank-Yous</strong> tab instead (see above), but the library is where they live.
              </p>
              <figure className="my-4 flex items-center gap-4">
                <img
                  src={emailImagePlaceholder}
                  alt="Two elves sneak off with a framed portrait while Santa looks on through a magnifying glass"
                  width={600}
                  height={600}
                  loading="lazy"
                  className="h-44 w-44 shrink-0 rounded-lg border border-gray-200 bg-white shadow-sm"
                />
                <figcaption className="text-sm text-gray-500">
                  This is what a recipient sees in place of a picture that's no longer in the library — never a broken-image icon.
                </figcaption>
              </figure>
              <h3>Email templates</h3>
              <HelpImage
                src={adminEmailTemplates}
                alt="The Emails page on its Templates tab, listing email examples grouped by recipient, with one entry expanded to show the email's preview"
                caption="Every templated email, exactly as the recipient would see it."
              />
              <p>
                Wondering what an email looks like before it goes out? The <strong>Templates</strong> tab shows an example of every email
                the app sends — invites, verification notices, sponsorship confirmations, payment requests — grouped by who receives it,
                each with its subject line and when it goes out. Open one to read it exactly as the recipient would; nothing is sent. Only
                templated emails are listed — custom messages and campaigns carry your own text. The examples carry sample names and links,
                so treat one as what an email looks like, not as a copy of a particular send.
              </p>
              <h3>Unsubscribed emails</h3>
              <HelpImage
                src={adminEmailUnsubscribes}
                alt="The Emails page on its Unsubscribes tab, listing addresses that opted out"
                caption="These addresses are excluded from future app emails."
              />
              <p>When someone clicks unsubscribe in an app email, their address lands here and the app stops emailing them.</p>
            </>
          ),
        },
        {
          id: "zeffy-payments",
          title: "Zeffy payments",
          body: (
            <>
              <p>
                Donors pay through Zeffy, a card processor. The app keeps a local list of the campaign's succeeded payments and matches each
                one to the donor's sponsorship automatically, by buyer email. While any payment is waiting for you, the admin dashboard
                shows a banner.
              </p>
              <HelpImage
                src={adminZeffyPayments}
                alt="The Zeffy payments page with a table of unmatched payments, a Sync with Zeffy button and a Match manually button"
                caption="Unmatched payments need a manual match. The Show matched checkbox reveals the rest."
              />
              <p>
                If a payment could not be matched (the donor used a different email, for example), it shows as Unmatched. Use{" "}
                <strong>Match manually</strong> to attach it to the right sponsorship. Donors who pay an amount that differs from their cart
                see a notice that an admin will review it, and you can find that payment here. For a payment that can't be matched at all (a
                duplicate or a gift meant for another campaign, say), use <strong>Seen</strong> — it stops counting toward the banner while
                keeping it in the history.
              </p>
              <p>
                The table shows unmatched payments by default. Tick <strong>Show matched</strong> to see the full history, including matched
                and seen payments.
              </p>
              <p>
                New payments appear as they arrive (and a background sync runs hourly). <strong>Sync with Zeffy</strong> pulls any missing
                payments immediately — useful right after a donor pays.
              </p>
              <p>
                Payments on the separate general-donation campaign never appear here — they feed the <strong>Thank-You Emails</strong> list
                instead (the reconciliation page only ever needs to handle sponsorship payments).
              </p>
            </>
          ),
        },
        {
          id: "csv-import",
          title: "CSV import",
          body: (
            <>
              <p>
                Setting up an event usually starts with a spreadsheet. The CSV import brings referrers, families, people, and users in from
                a single file.
              </p>
              <HelpImage
                src={adminCsvUpload}
                alt="The CSV import page with a drag and drop area and a Show template button"
                caption="Show template gives you the file layout to fill in."
              />
              <p>
                Click <strong>Show template</strong> to see the exact file layout, fill it in, then drag the file into the box (or browse
                for it) and click <strong>Import CSV</strong>. The import creates whatever sections are present in the file, so you can
                import just referrers, just families, or everything at once.
              </p>
            </>
          ),
        },
        {
          id: "role-guides",
          title: "Guides for other roles",
          body: (
            <>
              <p>
                You can open every guide on this site, so you can see each page exactly as that user sees it. When someone asks for help,
                open their guide, send them the link, or take a screenshot of the guide and point at the part you mean.
              </p>
              <ul>
                <li>
                  <Link to={ROUTES.HELP_REFERRER} className="underline">
                    Referrer Guide
                  </Link>
                  : invite codes, verifying families, and reviewing wish lists.
                </li>
                <li>
                  <Link to={ROUTES.HELP_FAMILY} className="underline">
                    Family Guide
                  </Link>
                  : adding people, writing wishes, and what happens after DONE.
                </li>
                <li>
                  <Link to={ROUTES.HELP_PURCHASER} className="underline">
                    Purchaser Guide
                  </Link>
                  : the assigned gifts list and marking gifts purchased.
                </li>
                <li>
                  <Link to={ROUTES.HELP_DELIVERY} className="underline">
                    Delivery Guide
                  </Link>
                  : delivery slips for assigned families.
                </li>
                <li>
                  <Link to={ROUTES.HELP_DONOR} className="underline">
                    Sponsor Guide
                  </Link>
                  : the public guide donors read before and after sponsoring. Handy to share with people who are still deciding.
                </li>
              </ul>
            </>
          ),
        },
      ]}
    />
  );
}
