import * as z from "zod";
import { recordPasswordFailure, TOO_MANY_PASSWORD_ATTEMPTS_MESSAGE, tooManyPasswordFailures } from "@/lib/auth/login-limit";
import { verifyPassword } from "@/lib/auth/password";
import { activeUserByPhone, deviceField, login, phoneField } from "@/lib/api/auth";
import { ApiError, body, open } from "@/lib/api/http";

export const POST = open(async (request) => {
  const input = await body(request, z.object({ phone: phoneField, password: z.string({ error: "رمز عبور را وارد کنید" }).min(1, { error: "رمز عبور را وارد کنید" }), device: deviceField }));
  if (await tooManyPasswordFailures(input.phone)) throw new ApiError(429, "too_many", TOO_MANY_PASSWORD_ATTEMPTS_MESSAGE);
  const user = await activeUserByPhone(input.phone);
  if (!user?.passwordHash || !(await verifyPassword(user.passwordHash, input.password))) {
    await recordPasswordFailure(user?.id ?? null, input.phone, "api");
    throw new ApiError(401, "bad_password", "شماره یا رمز عبور اشتباه است");
  }
  return login(user, input.device, "password", request.headers.get("user-agent"));
});
