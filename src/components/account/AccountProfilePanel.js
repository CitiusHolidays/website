"use client";

import { LONGEST_PROFILE_NAME, PROFILE_NAME_TOO_LONG } from "@convex/lib/profileName";
import { ConvexError } from "convex/values";
import { m } from "motion/react";
import { useReducer, useRef, useState } from "react";
import { Button } from "@/components/ui/application-button";
import { isPhoneNumber, PHONE_NUMBER_MESSAGE } from "@/lib/contact/phoneNumber";
import { formatDisplayDate } from "@/lib/formatDate";
import { PRIVATE_FORM } from "@/lib/privateForm";
import { formatProfileUpdateError, readJsonError } from "@/lib/userFacingErrors";
import { ACCOUNT_CONTAINER_VARIANTS, ProfileAlert, ProfileField, ProfileInput } from "./AccountUi";
import { PhoneMessagesChoice } from "./PhoneMessagesChoice";

const formDetails = (user) => ({
  name: user.name || "",
  phoneNumber: user.phoneNumber || "",
});

// Only what was changed in this form: newer details may have been saved somewhere else meanwhile.
const changedDetails = (shown, typed) => ({
  name: typed.name === shown.name.trim() ? undefined : typed.name,
  phoneNumber: typed.phoneNumber === shown.phoneNumber.trim() ? undefined : typed.phoneNumber,
});

function createProfileState(user) {
  return {
    isEditingProfile: false,
    isSavingProfile: false,
    profileAlert: null,
    profileForm: formDetails(user),
    savedProfileData: undefined,
    /** What the form showed when it was opened. */
    shownDetails: formDetails(user),
  };
}

const PROFILE_REDUCERS = new Map([
  ["patch", (state, action) => ({ ...state, ...action.patch })],
  [
    "setFormField",
    (state, action) => ({
      ...state,
      profileForm: { ...state.profileForm, [action.field]: action.value },
    }),
  ],
]);

function profileReducer(state, action) {
  const reduce = PROFILE_REDUCERS.get(action.type);
  return reduce ? reduce(state, action) : state;
}

// Kept outside the component so the handler needs no try/finally, which React Compiler cannot
// compile. This request never throws, so the caller always unlocks after awaiting it.
async function putProfile(changes) {
  try {
    const response = await fetch("/api/profile", {
      body: JSON.stringify(changes),
      headers: {
        "Content-Type": "application/json",
      },
      method: "PUT",
    });
    if (!response.ok) {
      return {
        message: formatProfileUpdateError({
          message: await readJsonError(response),
          status: response.status,
        }),
        ok: false,
      };
    }
    const data = await response.json();
    return { ok: true, phoneMessagesEnded: data.phoneMessagesEnded === true, user: data.user };
  } catch {
    return { message: formatProfileUpdateError(), ok: false };
  }
}

const ANSWER_NOT_SAVED =
  "Your details are saved, but your choice about phone messages is not. Edit your details and choose again.";
const NUMBER_CHANGED =
  "Your phone number was changed somewhere else, so your choice about phone messages was not saved. Load this page again, check your number and choose again.";

// The choice belongs to the number that was just saved. The profile is saved either way. Returns
// what to say when the choice is not.
async function saveMessagesAnswer(answer, phoneNumber) {
  if (answer?.phone.trim() !== phoneNumber) {
    return null;
  }
  try {
    await answer.save();
    return null;
  } catch (error) {
    return error instanceof ConvexError && error.data === "PHONE_NUMBER_CHANGED"
      ? NUMBER_CHANGED
      : ANSWER_NOT_SAVED;
  }
}

function savedAlert({ answer, answerProblem, ended }) {
  if (answerProblem) {
    return { message: answerProblem, type: "error" };
  }
  let news = "";
  if (ended) {
    news = " Messages and day plan reminders to your old number have ended.";
  } else if (answer === "stop") {
    news = " Messages and day plan reminders to this number have ended.";
  }
  return { message: `Profile updated successfully.${news}`, type: "success" };
}

/** `phoneMessages`: this person can be asked about messages on their phone. */
export function AccountProfilePanel({ phoneMessages = false, user }) {
  const [state, dispatch] = useReducer(profileReducer, user, createProfileState);
  const {
    savedProfileData,
    profileForm,
    isEditingProfile,
    isSavingProfile,
    profileAlert,
    shownDetails,
  } = state;
  const profileData = savedProfileData ?? user;
  const formRef = useRef(null);
  const savingRef = useRef(false);
  const [messagesAnswer, setMessagesAnswer] = useState(null);

  const memberSince = profileData?.createdAt
    ? formatDisplayDate(profileData.createdAt)
    : "Not available";

  const handleProfileInput = (field, value) => {
    dispatch({ field, type: "setFormField", value });
  };
  const handleNameInput = (value) => handleProfileInput("name", value);
  const handlePhoneInput = (value) => handleProfileInput("phoneNumber", value);

  const resetProfileForm = () => {
    if (savingRef.current) {
      return;
    }
    setMessagesAnswer(null);
    dispatch({
      patch: {
        isEditingProfile: false,
        profileAlert: null,
        profileForm: formDetails(profileData),
      },
      type: "patch",
    });
  };

  const handleProfileSave = async (event) => {
    event.preventDefault();
    if (savingRef.current || !isEditingProfile) {
      return;
    }
    const trimmedName = (profileForm.name || "").trim();
    const trimmedPhone = (profileForm.phoneNumber || "").trim();

    if (!trimmedName || trimmedName.length < 2) {
      dispatch({
        patch: {
          profileAlert: {
            message: "Please enter your full name (at least 2 characters).",
            type: "error",
          },
        },
        type: "patch",
      });
      formRef.current?.querySelector('[name="name"]')?.focus();
      return;
    }

    const changed = changedDetails(shownDetails, { name: trimmedName, phoneNumber: trimmedPhone });
    if (changed.name && trimmedName.length > LONGEST_PROFILE_NAME) {
      dispatch({
        patch: {
          profileAlert: {
            message: PROFILE_NAME_TOO_LONG,
            type: "error",
          },
        },
        type: "patch",
      });
      formRef.current?.querySelector('[name="name"]')?.focus();
      return;
    }

    if (trimmedPhone && !isPhoneNumber(trimmedPhone)) {
      dispatch({
        patch: {
          profileAlert: {
            message: PHONE_NUMBER_MESSAGE,
            type: "error",
          },
        },
        type: "patch",
      });
      formRef.current?.querySelector('[name="phoneNumber"]')?.focus();
      return;
    }

    savingRef.current = true;
    dispatch({ patch: { isSavingProfile: true, profileAlert: null }, type: "patch" });
    const result = await putProfile(changed);
    const answerProblem = result.ok ? await saveMessagesAnswer(messagesAnswer, trimmedPhone) : null;
    savingRef.current = false;

    if (!result.ok) {
      dispatch({
        patch: {
          isSavingProfile: false,
          profileAlert: {
            message: result.message,
            type: "error",
          },
        },
        type: "patch",
      });
      return;
    }

    setMessagesAnswer(null);
    dispatch({
      patch: {
        isEditingProfile: false,
        isSavingProfile: false,
        profileAlert: savedAlert({
          answer: messagesAnswer?.kind,
          answerProblem,
          ended: result.phoneMessagesEnded,
        }),
        profileForm: formDetails(result.user ?? {}),
        savedProfileData: {
          ...profileData,
          ...result.user,
        },
      },
      type: "patch",
    });
  };
  const beginProfileEdit = () => {
    dispatch({
      patch: {
        isEditingProfile: true,
        profileAlert: null,
        profileForm: formDetails(profileData),
        shownDetails: formDetails(profileData),
      },
      type: "patch",
    });
  };

  return (
    <m.form
      {...PRIVATE_FORM}
      animate="visible"
      aria-busy={isSavingProfile}
      className="account-card overflow-hidden rounded-sm"
      exit={{ opacity: 0, y: 10 }}
      initial="hidden"
      key="profile"
      noValidate
      onSubmit={handleProfileSave}
      ref={formRef}
      variants={ACCOUNT_CONTAINER_VARIANTS}
    >
      <div className="border-gray-100 border-b p-8">
        <div className="flex flex-col justify-between gap-4 md:flex-row md:items-center">
          <div>
            <h2 className="account-display text-3xl text-[var(--account-ink)]">Personal Details</h2>
            <p className="text-[var(--account-muted)] text-sm">
              Update how we reach you and what shows on bookings.
            </p>
          </div>
          {isEditingProfile ? (
            <div className="flex items-center gap-3">
              <Button
                className="inline-flex min-h-11 items-center rounded-full border border-[var(--account-border)] px-4 py-2 font-medium text-[var(--account-muted)] text-sm transition-colors hover:bg-[var(--account-paper)]"
                disabled={isSavingProfile}
                onClick={resetProfileForm}
                surface="account"
                type="button"
              >
                Cancel
              </Button>
              <Button
                className={`inline-flex min-h-11 items-center rounded-full px-4 py-2 font-semibold text-sm transition-colors disabled:opacity-100 ${
                  isSavingProfile
                    ? "cursor-not-allowed bg-[var(--account-night)]/60 text-white"
                    : "bg-[var(--account-night)] text-white hover:bg-[var(--account-ink)]"
                }`}
                loading={isSavingProfile}
                surface="account"
                type="submit"
              >
                {isSavingProfile ? "Saving…" : "Save Changes"}
              </Button>
            </div>
          ) : (
            <Button
              className="inline-flex min-h-11 items-center rounded-full border border-[var(--account-night)] px-4 py-2 font-semibold text-[var(--account-night)] text-sm transition-colors hover:bg-[var(--account-night)] hover:text-white"
              onClick={beginProfileEdit}
              surface="account"
              type="button"
            >
              Edit Details
            </Button>
          )}
        </div>
        {profileAlert ? (
          <ProfileAlert message={profileAlert.message} type={profileAlert.type} />
        ) : null}
      </div>

      {isEditingProfile ? (
        <div className="grid gap-x-12 gap-y-8 p-8 md:grid-cols-2">
          <ProfileInput
            autoComplete="name"
            disabled={isSavingProfile}
            label="Full Name"
            name="name"
            onChange={handleNameInput}
            placeholder="Enter your full name"
            value={profileForm.name}
          />
          <ProfileInput disabled label="Email Address" value={profileData.email} />
          <div>
            <ProfileInput
              autoComplete="tel"
              disabled={isSavingProfile}
              label="Phone Number"
              name="phoneNumber"
              onChange={handlePhoneInput}
              placeholder="+1 555-123-4567"
              type="tel"
              value={profileForm.phoneNumber}
            />
            {phoneMessages ? (
              <PhoneMessagesChoice
                answer={messagesAnswer}
                disabled={isSavingProfile}
                onAnswer={setMessagesAnswer}
                phone={profileForm.phoneNumber}
                savedPhone={profileData.phoneNumber || ""}
              />
            ) : null}
          </div>
          <ProfileField label="Member Since" value={memberSince} />
        </div>
      ) : (
        <div className="grid gap-x-12 gap-y-8 p-8 md:grid-cols-2">
          <ProfileField label="Full Name" value={profileData.name} />
          <ProfileField label="Email Address" value={profileData.email} />
          <ProfileField label="Phone Number" value={profileData.phoneNumber || "Not provided"} />
          <ProfileField label="Member Since" value={memberSince} />
        </div>
      )}

      <div className="border-[var(--account-border)] border-t bg-[var(--account-paper)] p-8">
        <h3 className="account-display mb-4 text-2xl text-[var(--account-ink)]">
          Passport Details
        </h3>
        <p className="mb-4 text-[var(--account-muted)] text-sm">
          Passport information is kept securely by the Citius travel desk and is not shown here.
        </p>
        <div className="flex max-w-md items-center gap-3 rounded-sm border border-[var(--account-border)] bg-white p-4 text-[var(--account-muted)] text-sm">
          <div className="size-2 rounded-full bg-green-500" />
          {profileData.hasPassportDetails
            ? "Passport details on file"
            : "No passport details provided"}
        </div>
      </div>
    </m.form>
  );
}
