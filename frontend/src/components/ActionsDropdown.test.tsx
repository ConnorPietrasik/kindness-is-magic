import { cleanup, render, screen, within } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, describe, expect, it, vi } from "vitest";
import { type ActionItem, ActionsDropdown } from "./ActionsDropdown";

afterEach(() => {
  cleanup();
});

const defaultItems: ActionItem[] = [
  { label: "Edit", variant: "secondary", onClick: vi.fn() },
  { label: "Delete", variant: "danger", onClick: vi.fn() },
];

function getTrigger() {
  return screen.getByRole("button", { name: /more actions/i });
}

function getMenu() {
  return screen.getByRole("menu");
}

describe("ActionsDropdown", () => {
  it("renders trigger button when items are provided", () => {
    render(<ActionsDropdown items={defaultItems} />);
    expect(getTrigger()).toBeInTheDocument();
  });

  it("hides trigger when items array is empty", () => {
    render(<ActionsDropdown items={[]} />);
    expect(screen.queryByRole("button", { name: /more actions/i })).not.toBeInTheDocument();
  });

  it("hides trigger when all items are disabled", () => {
    render(<ActionsDropdown items={defaultItems.map((item): ActionItem => ({ ...item, disabled: true }))} />);
    expect(screen.queryByRole("button", { name: /more actions/i })).not.toBeInTheDocument();
  });

  it("shows trigger when some items are disabled but not all", () => {
    render(<ActionsDropdown items={[defaultItems[0]!, { ...defaultItems[1]!, disabled: true }]} />);
    expect(getTrigger()).toBeInTheDocument();
  });

  it("opens menu when trigger is clicked", async () => {
    const user = userEvent.setup();
    render(<ActionsDropdown items={defaultItems} />);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();

    await user.click(getTrigger());
    expect(getMenu()).toBeInTheDocument();
  });

  it("portals the menu to document.body so it escapes overflow clipping", async () => {
    const user = userEvent.setup();
    render(<ActionsDropdown items={defaultItems} />);

    await user.click(getTrigger());
    expect(getMenu().parentElement).toBe(document.body);
  });

  it("closes menu when trigger is clicked again", async () => {
    const user = userEvent.setup();
    render(<ActionsDropdown items={defaultItems} />);

    await user.click(getTrigger());
    expect(getMenu()).toBeInTheDocument();

    await user.click(getTrigger());
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("calls the correct onClick when a menu item is clicked", async () => {
    const user = userEvent.setup();
    const items = defaultItems.map((item) => ({ ...item, onClick: vi.fn() }));
    render(<ActionsDropdown items={items} />);

    await user.click(getTrigger());
    await user.click(getMenu());

    // Click the first visible item in the menu
    const menuItems = within(getMenu()).getAllByRole("menuitem");
    await user.click(menuItems[0]!);

    expect(items[0]!.onClick).toHaveBeenCalledTimes(1);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes menu on click outside", async () => {
    const user = userEvent.setup();
    const wrapper = render(<ActionsDropdown items={defaultItems} />);

    await user.click(getTrigger());
    expect(getMenu()).toBeInTheDocument();

    // Click on the document body (outside the dropdown)
    await user.click(wrapper.container);
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("closes menu on Escape key", async () => {
    const user = userEvent.setup();
    render(<ActionsDropdown items={defaultItems} />);

    await user.click(getTrigger());
    expect(getMenu()).toBeInTheDocument();

    await user.keyboard("{Escape}");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });

  it("renders menu items with correct labels", async () => {
    const user = userEvent.setup();
    render(<ActionsDropdown items={defaultItems} />);

    await user.click(getTrigger());
    const menu = getMenu();

    expect(within(menu).getByText("Edit")).toBeInTheDocument();
    expect(within(menu).getByText("Delete")).toBeInTheDocument();
  });

  it("disables disabled menu items", async () => {
    const user = userEvent.setup();
    const items: ActionItem[] = [
      { label: "Enabled", onClick: vi.fn() },
      { label: "Disabled", onClick: vi.fn(), disabled: true },
    ];
    render(<ActionsDropdown items={items} />);

    await user.click(getTrigger());
    const menu = getMenu();
    const disabledItem = within(menu).getByText("Disabled").closest("button");
    expect(disabledItem!).toBeDisabled();
  });

  it("does not call onClick for disabled items", async () => {
    const user = userEvent.setup();
    const onClick = vi.fn();
    render(
      <ActionsDropdown
        items={[
          { label: "Disabled", onClick, disabled: true },
          { label: "Other", onClick: vi.fn() },
        ]}
      />
    );

    await user.click(getTrigger());
    const menu = getMenu();
    const disabledItem = within(menu).getByText("Disabled").closest("button");
    await user.click(disabledItem!);

    expect(onClick).not.toHaveBeenCalled();
  });

  it("disables trigger when disabled prop is true", () => {
    render(<ActionsDropdown items={defaultItems} disabled />);
    expect(getTrigger()).toBeDisabled();
  });

  it("renders children alongside the trigger", () => {
    render(
      <ActionsDropdown items={defaultItems}>
        <span data-testid="child">Sibling content</span>
      </ActionsDropdown>
    );
    expect(screen.getByTestId("child")).toBeInTheDocument();
    expect(getTrigger()).toBeInTheDocument();
  });

  it("applies danger styling to danger variant items", async () => {
    const user = userEvent.setup();
    render(<ActionsDropdown items={[{ label: "Danger action", variant: "danger", onClick: vi.fn() }]} />);

    await user.click(getTrigger());
    const menu = getMenu();
    const dangerItem = within(menu).getByText("Danger action").closest("button");
    expect(dangerItem).toHaveClass("text-red-600");
  });

  describe("viewport clamping", () => {
    // jsdom has no layout engine: stub the trigger's viewport rect and the
    // mounted menu's height so computePosition's clamp/flip pass runs.
    const originalOffsetHeight = Object.getOwnPropertyDescriptor(HTMLElement.prototype, "offsetHeight");
    const originalInnerHeight = Object.getOwnPropertyDescriptor(window, "innerHeight");

    function stubGeometry(triggerTop: number, triggerBottom: number, menuHeight: number, innerHeight = 768) {
      vi.spyOn(HTMLElement.prototype, "getBoundingClientRect").mockReturnValue({
        top: triggerTop,
        bottom: triggerBottom,
        left: 100,
        right: 200,
        width: 100,
        height: triggerBottom - triggerTop,
        x: 100,
        y: triggerTop,
        toJSON: () => ({}),
      } as DOMRect);
      Object.defineProperty(HTMLElement.prototype, "offsetHeight", { value: menuHeight, configurable: true });
      Object.defineProperty(window, "innerHeight", { value: innerHeight, configurable: true });
    }

    afterEach(() => {
      vi.restoreAllMocks();
      if (originalOffsetHeight) Object.defineProperty(HTMLElement.prototype, "offsetHeight", originalOffsetHeight);
      if (originalInnerHeight) Object.defineProperty(window, "innerHeight", originalInnerHeight);
    });

    it("opens below the trigger when there is room", async () => {
      const user = userEvent.setup();
      stubGeometry(100, 130, 120);
      render(<ActionsDropdown items={defaultItems} />);

      await user.click(getTrigger());
      expect(getMenu().style.top).toBe("134px"); // trigger bottom + 4
    });

    it("flips above the trigger when the viewport has no room below", async () => {
      const user = userEvent.setup();
      // Menu (120px) below the trigger would run past the jsdom viewport
      // (768px): 700 + 4 + 120 = 824 > 760. Above fits: 670 - 4 - 120 = 546.
      stubGeometry(670, 700, 120);
      render(<ActionsDropdown items={defaultItems} />);

      await user.click(getTrigger());
      expect(getMenu().style.top).toBe("546px");
    });

    it("clamps into the viewport when neither side fits", async () => {
      const user = userEvent.setup();
      // Short viewport (200px), 150px menu near the top: below runs past
      // 200 - 8, above needs 154px of a 26px headroom — the menu pins to the
      // top margin instead of hanging off-screen.
      stubGeometry(30, 60, 150, 200);
      render(<ActionsDropdown items={defaultItems} />);

      await user.click(getTrigger());
      expect(getMenu().style.top).toBe("8px");
    });
  });
});
