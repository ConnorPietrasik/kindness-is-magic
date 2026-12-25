/** Admin — Thank-You Emails (donors · family thank-yous) */

import { useSearchParams } from "react-router-dom";
import { FamilyThanksTab } from "../components/FamilyThanksTab";
import { FitWidthProvider } from "../components/FitWidthProvider";
import { HeaderBar } from "../components/HeaderBar";
import { ThankYouDonorsTab } from "../components/ThankYouDonorsTab";
import { useTableWidth } from "../hooks/useTableWidth";

type ThankYouTab = "donors" | "family";

/** Tab order = display order. "donors" is the default (no query param). */
const TABS: { key: ThankYouTab; label: string }[] = [
  { key: "donors", label: "Donors" },
  { key: "family", label: "Family Thank-Yous" },
];

/** Extra query-param values that name a tab ("donors" is the default). */
const TAB_PARAMS: ThankYouTab[] = ["family"];

function parseTab(raw: string | null): ThankYouTab {
  return TAB_PARAMS.includes(raw as ThankYouTab) ? (raw as ThankYouTab) : "donors";
}

export default function AdminThankYou() {
  const [searchParams, setSearchParams] = useSearchParams();

  const tab = parseTab(searchParams.get("tab"));

  // Per-tab table width: each tab honors its Table settings menu's width preference.
  const { widthClass: donorsWidthClass } = useTableWidth("adminThankYou");
  const { widthClass: familyWidthClass } = useTableWidth("adminFamilyThanks");
  const widthClass = tab === "family" ? familyWidthClass : donorsWidthClass;

  const selectTab = (next: ThankYouTab) => {
    const params = new URLSearchParams(searchParams);
    if (next === "donors") params.delete("tab");
    else params.set("tab", next);
    setSearchParams(params, { replace: true });
  };

  return (
    <div className="min-h-screen bg-slate-50">
      <HeaderBar />

      <main className="mx-auto w-full px-4 py-8 sm:px-6">
        <FitWidthProvider>
          <div className={`mx-auto ${widthClass}`}>
            {/* Header */}
            <div className="mb-6">
              <h2 className="text-xl font-bold text-violet-950">Thank-You Emails</h2>
            </div>

            {/* Tabs (URL-backed — each tab deep-links via ?tab=) */}
            <div role="tablist" className="mb-6 flex gap-4 border-b border-gray-200">
              {TABS.map(({ key, label }) => (
                <button
                  key={key}
                  role="tab"
                  type="button"
                  id={`thankyou-tab-${key}`}
                  aria-selected={tab === key}
                  aria-controls={tab === key ? `thankyou-tabpanel-${key}` : undefined}
                  onClick={() => tab !== key && selectTab(key)}
                  className={`border-b-2 px-1 py-2 text-sm font-medium transition-colors ${
                    tab === key ? "border-violet-600 text-violet-700" : "border-transparent text-gray-500 hover:text-gray-700"
                  }`}
                >
                  {label}
                </button>
              ))}
            </div>

            <div role="tabpanel" id={`thankyou-tabpanel-${tab}`} aria-labelledby={`thankyou-tab-${tab}`}>
              {tab === "donors" && <ThankYouDonorsTab />}
              {tab === "family" && <FamilyThanksTab />}
            </div>
          </div>
        </FitWidthProvider>
      </main>
    </div>
  );
}
