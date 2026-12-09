import { describe, expect, it } from "vitest";

import { COMPANY, companyFacts } from "./policy";

describe("the company's facts on the legal pages", () => {
  it("never holds a person's details in the code", () => {
    expect(COMPANY.address).toBeNull();
    expect(COMPANY.informationOfficer).toBeNull();
    expect(COMPANY.contact).toBeNull();
  });

  it("takes them from the server's settings, and leaves a gap without them", () => {
    const facts = companyFacts({
      BONAWORK_INFORMATION_OFFICER: " Test Officer ",
      BONAWORK_INFORMATION_CONTACT: "officer@example.test",
      BONAWORK_COMPANY_ADDRESS: "",
    });
    expect(facts.informationOfficer).toBe("Test Officer");
    expect(facts.contact).toBe("officer@example.test");
    expect(facts.address).toBeNull();
    expect(companyFacts({}).registeredName).toBe(COMPANY.registeredName);
  });
});
