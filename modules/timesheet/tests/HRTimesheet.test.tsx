import "@testing-library/jest-dom/vitest";
import { cleanup, render, screen, waitFor } from "@testing-library/react";
import userEvent from "@testing-library/user-event";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { HRTimesheet } from "@/modules/timesheet/pages/HRTimesheet";
import { apiGet } from "@/shared/lib/apiClient";
import { useDepartmentsStore } from "@/shared/store/departmentsStore";
import { makeTimesheet } from "./fixtures";
import type {
  Timesheet,
  TimesheetDetails,
} from "@/shared/components/timesheet/TimesheetGrid";

vi.mock("@/shared/lib/apiClient");

function currentPeriod() {
  const now = new Date();
  return { year: now.getFullYear(), month: now.getMonth() + 1 };
}

function makeSecondTimesheet(): TimesheetDetails {
  const sheet = makeTimesheet();
  return {
    ...sheet,
    ...currentPeriod(),
    id: 43,
    department_id: 7,
    department_name: "Бухгалтерия",
    status: "approved",
    employees: [
      { id: 9, last_name: "Петров", first_name: "Пётр", staff_number: "0101" },
    ],
    currentEmployeeIds: [9],
    current_staff_rows: [{ employee_id: 9, staff_number: "0101" }],
    entries: [],
    days: [],
  };
}

const DEPARTMENTS = [
  { id: 2, name: "Отдел эксплуатации" },
  { id: 7, name: "Бухгалтерия" },
  { id: 15, name: "Склад" },
];

describe("Табель HR: вариант «Всё учреждение»", () => {
  beforeEach(() => {
    const first = { ...makeTimesheet(), ...currentPeriod(), version: 2 };
    const second = makeSecondTimesheet();
    const older = {
      ...makeTimesheet(),
      ...currentPeriod(),
      id: 41,
      version: 1,
    };
    const details: Record<string, TimesheetDetails> = { 42: first, 43: second };
    const list: Timesheet[] = [second, first, older];
    useDepartmentsStore.setState({ departments: DEPARTMENTS, loaded: true });
    vi.mocked(apiGet).mockImplementation(async (path) => {
      if (path === "/timesheet/days/submitted") return [];
      if (path.startsWith("/timesheet?")) {
        const departmentId = Number(
          new URLSearchParams(path.slice(path.indexOf("?") + 1)).get(
            "departmentId",
          ),
        );
        return departmentId
          ? list.filter((item) => item.department_id === departmentId)
          : list;
      }
      if (/^\/timesheet\/\d+\/audit$/.test(path)) return [];
      const match = path.match(/^\/timesheet\/(\d+)$/);
      if (match && details[match[1]]) return details[match[1]];
      throw new Error(`Unexpected request: ${path}`);
    });
  });

  afterEach(() => {
    cleanup();
    vi.resetAllMocks();
    useDepartmentsStore.setState({ departments: [], loaded: false });
  });

  async function selectWholeInstitution(
    user: ReturnType<typeof userEvent.setup>,
  ) {
    await user.click(screen.getByRole("combobox", { name: "Отдел" }));
    await user.click(screen.getByRole("option", { name: "Всё учреждение" }));
    await waitFor(() =>
      expect(
        screen.getAllByRole("region", { name: "Табель за месяц" }),
      ).toHaveLength(2),
    );
  }

  it("показывает вариант первым пунктом и табели всех отделов", async () => {
    const user = userEvent.setup();
    render(<HRTimesheet />);
    await screen.findByRole("region", { name: "Табель за месяц" });

    await user.click(screen.getByRole("combobox", { name: "Отдел" }));
    const options = screen.getAllByRole("option");
    expect(options[0]).toHaveTextContent("Всё учреждение");
    expect(options[1]).toHaveTextContent("Отдел эксплуатации");
    await user.click(options[0]);

    await waitFor(() =>
      expect(
        screen.getAllByRole("region", { name: "Табель за месяц" }),
      ).toHaveLength(2),
    );
    expect(
      screen.getByRole("heading", { level: 3, name: /Бухгалтерия/ }),
    ).toBeVisible();
    expect(
      screen.getByRole("heading", { level: 3, name: /Отдел эксплуатации/ }),
    ).toBeVisible();
    expect(screen.getByRole("row", { name: /Петров/ })).toBeVisible();
    expect(screen.getByText("Нет табелей за период: Склад")).toBeVisible();
    expect(apiGet).toHaveBeenCalledWith("/timesheet/42");
    expect(apiGet).toHaveBeenCalledWith("/timesheet/43");
    expect(apiGet).not.toHaveBeenCalledWith("/timesheet/41");
    expect(screen.getByRole("combobox", { name: "Отдел" })).toHaveTextContent(
      "Всё учреждение",
    );
  });

  it("возвращается к табелю одного отдела", async () => {
    const user = userEvent.setup();
    render(<HRTimesheet />);
    await screen.findByRole("region", { name: "Табель за месяц" });
    await selectWholeInstitution(user);

    await user.click(screen.getByRole("combobox", { name: "Отдел" }));
    await user.click(screen.getByRole("option", { name: "Бухгалтерия" }));

    await waitFor(() =>
      expect(
        screen.getAllByRole("region", { name: "Табель за месяц" }),
      ).toHaveLength(1),
    );
    expect(screen.getByRole("combobox", { name: "Отдел" })).toHaveTextContent(
      "Бухгалтерия",
    );
    expect(screen.getByRole("row", { name: /Петров/ })).toBeVisible();
  });

  it("показывает журнал каждого отдела", async () => {
    const user = userEvent.setup();
    render(<HRTimesheet />);
    await screen.findByRole("region", { name: "Табель за месяц" });
    await selectWholeInstitution(user);

    await user.click(screen.getByRole("tab", { name: "Журнал" }));

    await waitFor(() =>
      expect(
        screen.getAllByRole("region", { name: "Журнал табеля" }),
      ).toHaveLength(2),
    );
    expect(
      screen.queryByRole("region", { name: "Табель за месяц" }),
    ).not.toBeInTheDocument();
  });
});
