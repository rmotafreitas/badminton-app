import {
  AddMemberBodySchema,
  AssignClubBodySchema,
  ClubBodySchema,
  ClubDetailSchema,
  ClubImageParamsSchema,
  ClubListSchema,
  ClubSchema,
  CreateClubBodySchema,
  ErrorResponseSchema,
  IdParamsSchema,
  ImageUploadSchema,
  MemberParamsSchema,
  MemberRolesResponseSchema,
  SetMemberRolesBodySchema,
  UserSummarySchema,
} from "@bb/contracts";
import { Elysia } from "elysia";
import { z } from "zod";
import { type Authentication, uploadBytes } from "@/http";
import type { ApiDeps } from "@/modules/deps";
import { presentClub, presentClubDetail, presentUserSummary } from "@/modules/presenters";

const errors = { 400: ErrorResponseSchema, 401: ErrorResponseSchema, 403: ErrorResponseSchema, 404: ErrorResponseSchema, 409: ErrorResponseSchema, 422: ErrorResponseSchema, 429: ErrorResponseSchema };

const clubInput = (body: z.infer<typeof ClubBodySchema>) => ({
  name: body.name,
  location: body.location === undefined ? undefined : body.location || null,
});

export function clubRoutes(auth: Authentication, deps: ApiDeps) {
  return new Elysia({ name: "module.clubs", prefix: "/clubs" })
    .use(auth)
    .get("/", async ({ actor }) => (await deps.listClubs.execute({ actor })).map(presentClub), {
      auth: true,
      response: { 200: ClubListSchema, ...errors },
    })
    .post(
      "/",
      async ({ actor, body }) => {
        const input = clubInput(body);
        return presentClub(await deps.createClub.execute({ actor, input: { ...input, name: body.name } }));
      },
      { auth: true, body: CreateClubBodySchema, response: { 200: ClubSchema, ...errors } },
    )
    .post(
      "/assignments",
      async ({ actor, body, status }) => {
        await deps.assignUserToClub.execute({ actor, userId: body.userId, clubId: body.clubId });
        return status(204, undefined);
      },
      { auth: true, body: AssignClubBodySchema, response: { 204: z.void(), ...errors } },
    )
    .get("/:id", async ({ actor, params }) => presentClubDetail(await deps.getClub.execute({ actor, clubId: params.id })), {
      auth: true,
      params: IdParamsSchema,
      response: { 200: ClubDetailSchema, ...errors },
    })
    .patch(
      "/:id",
      async ({ actor, params, body }) =>
        presentClub(await deps.updateClub.execute({ actor, clubId: params.id, input: clubInput(body) })),
      { auth: true, params: IdParamsSchema, body: ClubBodySchema, response: { 200: ClubSchema, ...errors } },
    )
    // The logo and banner, one at a time, after the club itself is saved.
    .put(
      "/:id/images/:field",
      async ({ actor, params, body }) => {
        await deps.setImage.execute({ actor, target: { owner: "club", id: params.id, field: params.field }, bytes: await uploadBytes(body.file) });
        return presentClub(await deps.getClub.execute({ actor, clubId: params.id }));
      },
      { auth: true, params: ClubImageParamsSchema, body: ImageUploadSchema, response: { 200: ClubSchema, ...errors } },
    )
    .delete(
      "/:id/images/:field",
      async ({ actor, params }) => {
        await deps.removeImage.execute({ actor, target: { owner: "club", id: params.id, field: params.field } });
        return presentClub(await deps.getClub.execute({ actor, clubId: params.id }));
      },
      { auth: true, params: ClubImageParamsSchema, response: { 200: ClubSchema, ...errors } },
    )
    .delete(
      "/:id",
      async ({ actor, params, status }) => {
        await deps.deleteClub.execute({ actor, clubId: params.id });
        return status(204, undefined);
      },
      { auth: true, params: IdParamsSchema, response: { 204: z.void(), ...errors } },
    )
    // Membership: club admins manage their own club, system admins any club.
    .post(
      "/:id/members",
      async ({ actor, params, body }) => presentUserSummary(await deps.addClubMember.execute({ actor, clubId: params.id, input: body })),
      { auth: true, params: IdParamsSchema, body: AddMemberBodySchema, response: { 200: UserSummarySchema, ...errors } },
    )
    .put(
      "/:id/members/:userId/roles",
      async ({ actor, params, body }) => ({
        roles: await deps.setMemberRoles.execute({ actor, clubId: params.id, userId: params.userId, roles: body.roles }),
      }),
      { auth: true, params: MemberParamsSchema, body: SetMemberRolesBodySchema, response: { 200: MemberRolesResponseSchema, ...errors } },
    )
    .delete(
      "/:id/members/:userId",
      async ({ actor, params, status }) => {
        await deps.removeClubMember.execute({ actor, clubId: params.id, userId: params.userId });
        return status(204, undefined);
      },
      { auth: true, params: MemberParamsSchema, response: { 204: z.void(), ...errors } },
    );
}
