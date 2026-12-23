import deliveryDashboard from "../assets/help/delivery-dashboard.png";
import deliverySlips from "../assets/help/delivery-slips.png";
import { HelpImage } from "../components/HelpImage";
import { HelpPage } from "../components/HelpPage";
import { ROLE_HOME } from "../lib/routes";

/**
 * Delivery guide: delivering to your assigned families.
 * Section ids match the screenshot slugs.
 */
export default function HelpDelivery() {
  return (
    <HelpPage
      backTo={ROLE_HOME.delivery}
      title="Delivery Guide"
      intro={
        <p>
          You get the gifts from the shopping table to the family's hands. The program hands you everything you need: your families, their
          addresses, and a print-ready slip for your route.
        </p>
      }
      sections={[
        {
          id: "dashboard",
          title: "Your dashboard",
          body: (
            <>
              <p>Your dashboard lists the families assigned to you, with everything you need to reach them.</p>
              <HelpImage
                src={deliveryDashboard}
                alt="The delivery dashboard with two assigned family cards showing address, contact, and phone"
                caption="Each card carries the address, contact, and phone for one family."
              />
              <h3>The family cards</h3>
              <p>
                Each card shows the family's display ID, address, contact name, phone, and how many people are in the home. The display ID
                (like 1-1) is how you match a packed bag to a family. When an admin has set a delivery method, the card shows it beside the
                display ID. When an admin has set a delivery date or time, the card shows them too.
              </p>
              <h3>Marking a family handed off</h3>
              <p>
                When a family picks up their gifts or you deliver them, use <strong>Mark handed off</strong> on the card. It stamps the
                current date and time — change it in the picker first if the handoff happened earlier. A handed-off family shows its
                hand-off time on the card, with <strong>Change handed-off time</strong> and <strong>Clear</strong> if you need to fix it.
              </p>
            </>
          ),
        },
        {
          id: "delivery-slips",
          title: "Delivery slips",
          body: (
            <>
              <p>Delivery slips are the address cards for your route. One card per family, with everything you need to find the door.</p>
              <HelpImage
                src={deliverySlips}
                alt="Printable delivery slips with each family's display ID, address, contact, and phone"
                caption="Print them and clip them to your bag."
              />
              <p>
                Each card carries the family's display ID, family name, the total gift count, address, contact, phone, and — when an admin
                has set one — a Method line and a Delivery line (date and morning, afternoon, or evening). The <strong>Slip size</strong>{" "}
                dropdown next to the Print button chooses Compact (several slips per page) or Full (one family per page, filling the page).
                Print them from the <strong>Print</strong> button in the top right, and clip them to the bags: the display ID on a card
                matches the label on the bag, so a bag always goes to the right address.
              </p>
              <h3>Day of delivery</h3>
              <ul>
                <li>Match each bag's label to its delivery card by display ID before you leave.</li>
                <li>Call the contact on the card to agree on a time, and check the address against the card before you knock.</li>
                <li>
                  A <strong>Method</strong> line on a card means the family has a handoff preference on file — Pickup, Delivery, or Other.
                  Read it before you drive out.
                </li>
                <li>
                  A <strong>Delivery</strong> line gives the date and part of the day the family expects delivery — plan your route around
                  it.
                </li>
              </ul>
            </>
          ),
        },
      ]}
    />
  );
}
