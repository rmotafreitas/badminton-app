import { ErrorResponseSchema, IdSchema, ImageUploadSchema, ProfileImageParamsSchema, ProfileSchema, UpdateProfileBodySchema } from "@bb/contracts";
import { Elysia } from "elysia";
import { z } from "zod";
import { type Authentication, uploadBytes } from "@/http";
import type { ApiDeps } from "@/modules/deps";
import { presentProfile } from "@/modules/presenters";

const errors = { 401: ErrorResponseSchema, 404: ErrorResponseSchema, 422: ErrorResponseSchema };
const imageErrors = { ...errors, 403: ErrorResponseSchema, 409: ErrorResponseSchema, 429: ErrorResponseSchema };
const blankToNull = (v: string | undefined) => (v === undefined ? undefined : v || null);

export function profileRoutes(auth: Authentication, deps: ApiDeps) {
  return new Elysia({ name: "module.profiles", prefix: "/profiles" })
    .use(auth)
    .get("/me", async ({ actor }) => presentProfile(await deps.getProfile.execute({ actor, userId: actor.userId })), {
      auth: true,
      response: { 200: ProfileSchema, ...errors },
    })
    .patch(
      "/me",
      async ({ actor, body }) => {
        const input = {
          name: body.name,
          birthday: blankToNull(body.birthday),
          sex: blankToNull(body.sex),
          bio: blankToNull(body.bio),
        };
        return presentProfile(await deps.updateMyProfile.execute({ actor, input }));
      },
      { auth: true, body: UpdateProfileBodySchema, response: { 200: ProfileSchema, ...errors } },
    )
    // One image at a time, after the profile itself is saved: a refused photo never makes the save look failed.
    .put(
      "/me/images/:field",
      async ({ actor, params, body }) => {
        await deps.setImage.execute({ actor, target: { owner: "profile", id: actor.userId, field: params.field }, bytes: await uploadBytes(body.file) });
        return presentProfile(await deps.getProfile.execute({ actor, userId: actor.userId }));
      },
      { auth: true, params: ProfileImageParamsSchema, body: ImageUploadSchema, response: { 200: ProfileSchema, ...imageErrors } },
    )
    .delete(
      "/me/images/:field",
      async ({ actor, params }) => {
        await deps.removeImage.execute({ actor, target: { owner: "profile", id: actor.userId, field: params.field } });
        return presentProfile(await deps.getProfile.execute({ actor, userId: actor.userId }));
      },
      { auth: true, params: ProfileImageParamsSchema, response: { 200: ProfileSchema, ...imageErrors } },
    )
    .get("/:userId", async ({ actor, params }) => presentProfile(await deps.getProfile.execute({ actor, userId: params.userId })), {
      auth: true,
      params: z.object({ userId: IdSchema }),
      response: { 200: ProfileSchema, ...errors },
    });
}
