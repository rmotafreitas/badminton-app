import type { Profile } from "@bb/contracts";
import { type QueryClient, queryOptions } from "@tanstack/react-query";
import { type Api, applyImages, type ImageChoice, unwrap } from "@/app/api";
import { staleTime } from "@/app/query-client";

export const profileKeys = {
  all: ["profiles"] as const,
  detail: (userId: string) => ["profiles", userId] as const,
};

export const profileQuery = (api: Api, userId: string) =>
  queryOptions({
    queryKey: profileKeys.detail(userId),
    queryFn: async () => unwrap(await api.profiles({ userId }).get()) as Profile,
    staleTime: staleTime.own,
    meta: { persist: true },
  });

export interface ProfileFormValues {
  name?: string;
  birthday?: string;
  sex?: string;
  bio?: string;
}

export const updateMyProfile = async (api: Api, values: ProfileFormValues) => unwrap(await api.profiles.me.patch(values)) as Profile;

/** After the profile is saved: the photo and banner, each through its own endpoint. */
export const saveMyProfileImages = (images: { photo?: ImageChoice; banner?: ImageChoice }, onField?: (field: string | null) => void) =>
  applyImages<Profile>("/api/profiles/me/images", images, onField);

/** A name or photo appears in the header (session), rosters and every game card. */
export const invalidateAfterProfile = (queryClient: QueryClient, profile: Profile) => {
  queryClient.setQueryData(profileKeys.detail(profile.userId), profile);
  return Promise.all([
    queryClient.invalidateQueries({ queryKey: ["session"] }),
    queryClient.invalidateQueries({ queryKey: ["clubs", "detail"] }),
    queryClient.invalidateQueries({ queryKey: ["games"] }),
  ]);
};
