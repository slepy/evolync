import { School } from "lucide-react-native";
import React, { useState } from "react";
import { Text, YStack } from "tamagui";
import { ChoiceList } from "../ChoiceList";
import { ListCard, ListCheckbox, ListIcon, ListRow, ListSection } from "../List";
import { MemberAvatar } from "../MemberAvatar";
import { SelectField } from "../SelectField";
import type { ListAccent } from "../List/accent";
import { AUDIENCE, type Audience, type AudienceMember } from "./audience";
import { SchoolSheet } from "./SchoolSheet";

export interface AudienceChoiceProps<T extends Audience> {
  /** "Who is it for?" (trainings) / "Who can see it?" (events). */
  title: string;
  accent: ListAccent;
  visibility: T;
  schoolId?: string;
  inviteeIds: string[];
  onVisibilityChange: (value: T) => void;
  onSchoolChange: (schoolId: string) => void;
  onInviteesChange: (ids: string[]) => void;
  schools: Array<{ id: string; name: string }>;
  members: AudienceMember[];
  errors?: { visibility?: string; schoolId?: string; inviteeIds?: string };
  disabled?: boolean;
}

/**
 * Audience choice (10A / 11A): entire organization, one school or selected
 * members. An option that needs more input shows its field right below the
 * choice once picked (board S section 4): Specific school the SCHOOL select
 * field (section 7, its sheet lists the schools, 10B1), Selected members the
 * SELECT MEMBERS checkbox list (section 5, 10B). A pick changes only the
 * school / the members. With a single school, choosing the school audience
 * picks it.
 */
export function AudienceChoice<T extends Audience>({
  title,
  accent,
  visibility,
  schoolId,
  inviteeIds,
  onVisibilityChange,
  onSchoolChange,
  onInviteesChange,
  schools,
  members,
  errors,
  disabled,
}: AudienceChoiceProps<T>) {
  const [schoolSheetOpen, setSchoolSheetOpen] = useState(false);
  const schoolName = schools.find((s) => s.id === schoolId)?.name;

  const choose = (value: T) => {
    if (value === AUDIENCE.SCHOOL && schools.length === 1 && schoolId !== schools[0].id) {
      onSchoolChange(schools[0].id);
    }
    onVisibilityChange(value);
  };

  const toggleMember = (id: string) =>
    onInviteesChange(inviteeIds.includes(id) ? inviteeIds.filter((m) => m !== id) : [...inviteeIds, id]);

  return (
    <YStack gap={16}>
      <ChoiceList<T>
        title={title}
        accent={accent}
        value={visibility}
        onChange={choose}
        disabled={disabled}
        error={errors?.visibility}
        options={[
          {
            value: AUDIENCE.ORGANIZATION as T,
            title: t("audienceEntireOrganization"),
            hint: t("audienceOrganizationHint"),
          },
          {
            value: AUDIENCE.SCHOOL as T,
            title: t("audienceSchool"),
            hint: t("audienceSchoolHint"),
          },
          {
            value: AUDIENCE.WHITELIST as T,
            title: t("audienceSelected"),
            hint: t("audienceSelectedHint"),
          },
        ]}
      />

      {visibility === AUDIENCE.SCHOOL ? (
        <YStack gap={8}>
          {schools.length === 0 ? (
            <Text fontSize={13} fontWeight="$secondary" color="$neutralMuted">
              {t("emptyNoSchools")}
            </Text>
          ) : (
            <SelectField
              label={t("school")}
              value={schoolName}
              placeholder={t("audienceSelectSchool")}
              leading={schoolName ? <ListIcon icon={School} accent="school" size={36} /> : undefined}
              accent={accent}
              open={schoolSheetOpen}
              onPress={() => {
                if (!disabled) setSchoolSheetOpen(true);
              }}
            />
          )}
          {errors?.schoolId ? (
            <Text fontSize={12.5} fontWeight="$secondary" color="$trashText">
              {errors.schoolId}
            </Text>
          ) : null}
        </YStack>
      ) : null}

      {visibility === AUDIENCE.WHITELIST ? (
        <ListSection
          variant="label"
          title={t("audienceSelectMembers")}
          accent={accent}
          chip={inviteeIds.length > 0 ? t("selectedCount", { count: inviteeIds.length }) : undefined}
        >
          {members.length === 0 ? (
            <Text fontSize={13} fontWeight="$secondary" color="$neutralMuted">
              {t("emptyNoMembersAvailable")}
            </Text>
          ) : (
            <ListCard role="group" aria-label={t("audienceSelectMembers")}>
              {members.map((member) => {
                const checked = inviteeIds.includes(member.id);
                return (
                  <ListRow
                    key={member.id}
                    size="md"
                    role="checkbox"
                    aria-checked={checked}
                    title={member.displayName}
                    subtitle={member.schoolName}
                    leading={<MemberAvatar name={member.displayName} uri={member.avatarUrl} rankId={member.rankId} />}
                    trailing={<ListCheckbox checked={checked} accent={accent} />}
                    onPress={disabled ? undefined : () => toggleMember(member.id)}
                  />
                );
              })}
            </ListCard>
          )}
          {errors?.inviteeIds ? (
            <Text fontSize={12.5} fontWeight="$secondary" color="$trashText">
              {errors.inviteeIds}
            </Text>
          ) : null}
        </ListSection>
      ) : null}

      <SchoolSheet
        open={schoolSheetOpen}
        onOpenChange={setSchoolSheetOpen}
        schools={schools}
        value={schoolId}
        onSelect={onSchoolChange}
        accent={accent}
      />
    </YStack>
  );
}
