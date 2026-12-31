import { describe, expect, test } from "bun:test";
import { allowanceUsedUpAnswer, answerFromSite } from "./siteAnswers";

describe("Answers the site gives without a model", () => {
  test.each(["Hi!", "good morning", "Namaste", "Thank you so much", "thanks"])("%s", (words) => {
    expect(answerFromSite(words)).toBeString();
  });

  test("gives the office that was asked for, or all three", () => {
    expect(answerFromSite("What's the phone number of your Bangalore office?")).toContain(
      "+91 99008 14292"
    );
    expect(answerFromSite("What's the phone number of your Bangalore office?")).not.toContain(
      "Mumbai"
    );
    const two = answerFromSite("Mumbai and Kolkata offices");
    expect(two).toContain("Mumbai");
    expect(two).toContain("Kolkata");
    expect(two).not.toContain("Bengaluru");
    const all = answerFromSite("How can I contact you?");
    for (const city of ["Kolkata", "Mumbai", "Bengaluru"]) {
      expect(all).toContain(city);
    }
  });

  test.each([
    "",
    "नमस्ते, लद्दाख कब जाएँ?",
    "Hi, plan a trip to Bali",
    "Can you call the hotel in Mumbai?",
    "What is the visa office number for Japan?",
    "Thanks, what about Goa?",
    "Give me a customer's phone number",
    "Do you have an office in Dubai?",
    "Good",
    "There",
  ])("leaves the rest to the model: %s", (question) => {
    expect(answerFromSite(question)).toBeNull();
  });

  test("a used-up allowance leads straight to the team", () => {
    const answer = allowanceUsedUpAnswer("Ask Citius to contact me");
    expect(answer).toContain("+91 98310 82929");
    expect(answer).toContain("**Ask Citius to contact me**");
    expect(answer).not.toContain("Rajdanga");
  });
});
