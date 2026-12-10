import { School } from "lucide-react-native";
import React, { useState } from "react";
import { ScrollView } from "react-native";
import { YStack } from "tamagui";
import { FormSheet } from "../FormSheet";
import { ListCard, ListCheck, ListIcon, ListRow } from "../List";
import type { ListAccent } from "../List/accent";
import { SearchField, matchesSearch } from "../SearchField";

/** More options than this get a search above the list (board S section 7). */
const SEARCH_FROM = 8;

export interface SchoolSheetProps {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  schools: Array<{ id: string; name: string }>;
  value?: string;
  onSelect: (schoolId: string) => void;
  accent: ListAccent;
}

/**
 * Select sheet of the SCHOOL field (board S section 7, 10B1): title, search
 * with more than 8 schools, a tap on a row chooses the school and closes.
 */
export function SchoolSheet({ open, onOpenChange, schools, value, onSelect, accent }: SchoolSheetProps) {
  const [query, setQuery] = useState("");
  const shown = schools.filter((s) => matchesSearch(query, s.name));

  const close = (next: boolean) => {
    if (!next) setQuery("");
    onOpenChange(next);
  };

  return (
    <FormSheet open={open} onOpenChange={close} title={t("school")}>
      <YStack gap={12}>
        {schools.length > SEARCH_FROM ? (
          <SearchField value={query} onChangeText={setQuery} placeholder={t("search")} accent={accent} />
        ) : null}
        <ScrollView style={{ maxHeight: 420 }}>
          <ListCard role="group" aria-label={t("school")}>
            {shown.map((school) => (
              <ListRow
                key={school.id}
                size="md"
                role="option"
                aria-selected={school.id === value}
                title={school.name}
                accent={accent}
                leading={<ListIcon icon={School} accent="school" size={44} />}
                trailing={school.id === value ? <ListCheck accent={accent} /> : undefined}
                onPress={() => {
                  onSelect(school.id);
                  close(false);
                }}
              />
            ))}
          </ListCard>
        </ScrollView>
      </YStack>
    </FormSheet>
  );
}
