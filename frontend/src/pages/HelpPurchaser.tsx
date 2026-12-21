import { Link } from "react-router-dom";
import purchaserGifts from "../assets/help/purchaser-gifts.png";
import purchaserWishCards from "../assets/help/purchaser-wish-cards.png";
import { HelpImage } from "../components/HelpImage";
import { HelpPage } from "../components/HelpPage";
import { ROLE_HOME, ROUTES } from "../lib/routes";

/**
 * Purchaser guide: buying the gifts assigned to you. Section ids match the
 * screenshot slugs.
 */
export default function HelpPurchaser() {
  return (
    <HelpPage
      backTo={ROLE_HOME.purchaser}
      title="Purchaser Guide"
      intro={
        <p>
          You are the hands behind the magic: you buy the gifts on your list and mark them as bought so the delivery team knows what is
          packed. Here is how your page works.
        </p>
      }
      sections={[
        {
          id: "assigned-gifts",
          title: "Your assigned gifts",
          body: (
            <>
              <p>
                The <strong>Assigned Gifts</strong> card on your dashboard opens your list: every wish an admin assigned to you, one row per
                gift.
              </p>
              <HelpImage
                src={purchaserGifts}
                alt="The assigned gifts page with a table of wishes and Edit, Mark purchased, and print buttons"
                caption="Each row tells you exactly what to buy, for whom, and in what size and color."
              />
              <h3>Reading a row</h3>
              <ul>
                <li>
                  <strong>ID</strong>: the wish's reference — the person's position plus a letter for the wish type (A practical, B fun, X
                  adult; family wishes end in -F), the same IDs the packing slips show.
                </li>
                <li>
                  <strong>PERSON</strong>: who the gift is for, or Family for a whole-household wish.
                </li>
                <li>
                  <strong>TYPE</strong>: family, adult, practical, or fun.
                </li>
                <li>
                  <strong>DESCRIPTION, SIZE, COLOR</strong>: exactly what to put in the bag.
                </li>
                <li>
                  <strong>PURCHASED</strong>: fills in once you mark the gift as bought.
                </li>
              </ul>
              <h3>Mark a gift purchased</h3>
              <p>
                Click <strong>Mark purchased</strong> on a row. A small form asks for the date (pre-filled with today), where you bought it,
                an optional note, and an optional received date. Save, and the row shows a green check with your date. Rows tinted soft
                green have a received date, so delivered gifts stand out at a glance.
              </p>
              <p>
                Clicked the wrong gift? The button turns into <strong>Unmark purchased</strong> once a row is marked — click it and confirm,
                and the purchase date, location and received date are cleared. Your note is kept.
              </p>
              <h3>Bulk actions and edits</h3>
              <p>
                Bought a whole family's list in one trip? Check several rows and click <strong>Mark purchased</strong> in the bulk actions
                bar above the list to mark them together. The form's Received At field starts empty, which clears the received date off
                those wishes — it confirms first when one of them already has a date. When the gifts arrive, check those rows and click{" "}
                <strong>Mark received</strong>
                to stamp them all with a received date at once — the form is pre-filled with today, so change it to record a day that has
                already passed, or hit <strong>Clear</strong> to empty it, which clears the received date off the checked wishes. It sets
                the received date and nothing else, so your purchase date and location survive — and a gift that came from somewhere other
                than your own shopping trip can still be marked received. Use <strong>Edit</strong> on a row to update the received date or
                your note, and the filters at the top (status, print status, received status, type, search, purchased date range) keep the
                list manageable.
              </p>
            </>
          ),
        },
        {
          id: "wish-cards",
          title: "Wish cards",
          body: (
            <>
              <p>
                When you buy the gifts, print your <strong>Wish Cards</strong> sheet — the <strong>Print all assigned</strong> button at the
                top of your assigned gifts list, or the card on your dashboard. It has one card per gift you are assigned, grouped by family
                in your list's default order. Print only a few instead: the row's ⋮ menu has <strong>Print wish card</strong> for a single
                gift, and the <strong>Print wish cards</strong> button in the bulk actions bar above the list prints just the checked rows.
              </p>
              <HelpImage
                src={purchaserWishCards}
                alt="The wish cards page: a grid of printable cards, one per assigned wish, each showing the wish's ID, a print layout dropdown, and a Print button"
                caption="One card per gift — the ID, who it is for, and exactly what to buy."
              />
              <p>
                Print the sheet and attach each card to the gift you buy for it. The big number on the card is the wish's ID — the person's
                ID plus a letter for the wish type (family wishes end in -F) — which is how the delivery team matches each gift to the right
                family and person.
              </p>
              <p>
                The <strong>Print layout</strong> dropdown next to the Print button chooses the sheet's density — full-size cards, or
                smaller ones that fit more per page and are easier to cut out and keep in your pocket while you shop. Check{" "}
                <strong>Include purchase info</strong> to add a purchased-where and purchaser-note line to every card — filled in for wishes
                you've already recorded, blank for the rest so you can write them in while you shop and enter them on the site later.
              </p>
              <p>
                <strong>Hide wish details</strong> prints the other way round: each card keeps its ID, the person's name and role, and their
                age, but leaves off the wish type word and what was wished for. Use it for the final print, when the card is going on a
                wrapped gift and the wish should stay a surprise — it saves cutting the wish off every card by hand. The ID's final letter
                still tells you which wish slot the gift fills.
              </p>
              <p>
                The sheet tracks when its cards were printed. After the print dialog closes — the Print button, or Ctrl+P — a popup asks
                <strong>Printed these cards?</strong>; confirming stamps a print date on every wish on the sheet (printing again updates it
                to the newer date). Cancel the popup if you didn't print, and clear a stamp any time with <strong>Mark unprinted</strong> on
                the sheet (shown when a card is marked), <strong>Mark printed</strong> / <strong>Mark unprinted</strong> in a row's ⋮ menu,
                or the <strong>Mark printed</strong> / <strong>Mark unprinted</strong> buttons over a checked selection on the assigned
                gifts list. The list's <strong>Printed</strong> column (hidden by default — the Table settings menu shows it) carries the
                date, and you can sort by it, filter a date range in its header, or use the <strong>Printed</strong> filter above the table
                to narrow the list to printed or not-yet-printed cards.
              </p>
            </>
          ),
        },
        {
          id: "delivery",
          title: "Delivering assigned families",
          body: (
            <>
              <p>
                An admin can also assign you as the delivery person for a family. Your dashboard has a <strong>My Families</strong> card and
                a <strong>Delivery Slips</strong> card: the first lists the families assigned to you (empty until an admin assigns you one)
                with their address, contact, phone, and any delivery method on file, and the second prints address cards for your route. The{" "}
                <Link to={ROUTES.HELP_DELIVERY} className="underline">
                  Delivery Guide
                </Link>{" "}
                walks through matching each bag to a family by display ID.
              </p>
            </>
          ),
        },
        {
          id: "browse",
          title: "Browse and sponsor families",
          body: (
            <>
              <p>
                Besides buying what is assigned to you, you can sponsor a family yourself: cover a family's full wish list with a gift
                sponsorship, or support a family with a cash sponsorship.
              </p>
              <p>
                Your dashboard has a <strong>Browse Families</strong> card that opens the public family list. The same list is open to
                everyone at any time, and the{" "}
                <Link to={ROUTES.HELP_DONOR} className="underline">
                  Sponsor Guide
                </Link>{" "}
                walks through picking a family, the cart, and paying.
              </p>
            </>
          ),
        },
      ]}
    />
  );
}
