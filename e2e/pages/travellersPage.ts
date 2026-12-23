import { expect } from "@playwright/test";
import { modalCombobox, modalField } from "../helpers/modal";
import { firstSelectableOptionLabel, selectOptionByMatchingLabel } from "../helpers/select";
import { PortalPage } from "./portalPage";

export class TravellersPage extends PortalPage {
  async open() {
    await this.gotoPortalView("/portal/travellers");
  }

  async firstAvailableJobCardLabel() {
    await this.toolbarAction("Add Traveller").click();
    const label = await firstSelectableOptionLabel(modalCombobox(this.page, "Job Card"));
    await this.page.getByTestId("portal-entity-modal-cancel").click();
    return label;
  }

  async filterByJobCard(jobCode: string) {
    await this.page.getByRole("button", { name: /^filters/i }).click();
    const filter = this.page.getByRole("combobox", { exact: true, name: "Job Card" });
    await selectOptionByMatchingLabel(filter, jobCode);
    await expect(filter).toContainText(jobCode);
    await this.page.keyboard.press("Escape");
    await expect(filter).toBeHidden();
  }

  async createTraveller(jobCode: string, fullName: string) {
    await this.toolbarAction("Add Traveller").click();
    if (jobCode) {
      await selectOptionByMatchingLabel(modalCombobox(this.page, "Job Card"), jobCode);
    }
    await modalField(this.page, "Full Name").fill(fullName);
  }

  travellerRow(fullName: string) {
    return this.rowContaining(fullName);
  }
}
