import { failureName } from "@convex/lib/failureName";
import { LONGEST_PROFILE_NAME, PROFILE_NAME_TOO_LONG } from "@convex/lib/profileName";
import { anyApi } from "convex/server";
import { NextResponse } from "next/server";
import { fetchAuthMutation, fetchAuthQuery } from "@/lib/auth-server";
import { isPhoneNumber, PHONE_NUMBER_MESSAGE } from "@/lib/contact/phoneNumber";
import { isCrossSiteBrowserRequest } from "@/lib/http/crossSiteRequest";
import { withApiRequestLogging } from "@/lib/observability/api-log";

async function handleProfileUpdate(request) {
  // Cookie-authenticated state change: refuse a forged cross-site browser request.
  if (isCrossSiteBrowserRequest(request)) {
    return NextResponse.json({ error: "Request origin not allowed." }, { status: 403 });
  }
  try {
    const sessionUser = await fetchAuthQuery(anyApi.auth.getCurrentUser, {});

    if (!sessionUser?.id) {
      return NextResponse.json(
        { error: "You must be signed in to update your profile." },
        { status: 401 }
      );
    }

    let body;
    try {
      body = await request.json();
    } catch {
      return NextResponse.json({ error: "Invalid request body." }, { status: 400 });
    }

    const { name, phoneNumber } = body || {};
    // The form sends only what the person changed. What does not come is left as it is saved.
    const trimmedName = name === undefined ? undefined : (name || "").toString().trim();
    const trimmedPhone =
      phoneNumber === undefined ? undefined : (phoneNumber || "").toString().trim();

    if (trimmedName !== undefined && trimmedName.length < 2) {
      return NextResponse.json(
        { error: "Please provide your full name (at least 2 characters)." },
        { status: 400 }
      );
    }

    if (trimmedName !== undefined && trimmedName.length > LONGEST_PROFILE_NAME) {
      return NextResponse.json({ error: PROFILE_NAME_TOO_LONG }, { status: 400 });
    }

    if (trimmedPhone && !isPhoneNumber(trimmedPhone)) {
      return NextResponse.json({ error: PHONE_NUMBER_MESSAGE }, { status: 400 });
    }

    const updated = await fetchAuthMutation(anyApi.userProfiles.updateMyProfile, {
      name: trimmedName,
      phoneNumber: trimmedPhone,
    });

    if (!updated) {
      return NextResponse.json({ error: "User not found." }, { status: 404 });
    }

    const responseUser = {
      createdAt: updated.createdAt,
      email: updated.email,
      hasPassportDetails: updated.hasPassportDetails,
      id: updated.id,
      image: updated.image,
      name: updated.name,
      phoneNumber: updated.phoneNumber || "",
      updatedAt: updated.updatedAt,
    };

    return NextResponse.json({
      phoneMessagesEnded: updated.phoneMessagesEnded === true,
      user: responseUser,
    });
  } catch (error) {
    console.error("Profile update error:", failureName(error));
    return NextResponse.json(
      { error: "Unable to update profile. Please try again." },
      { status: 500 }
    );
  }
}

export async function PUT(request) {
  return await withApiRequestLogging(request, "/api/profile", () => handleProfileUpdate(request));
}
