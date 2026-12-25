#include "runner.h"

#include "harness.h"

#include <stdint.h>
#include <stdio.h>
#include <string.h>

#ifndef TLPS_FUZZ_LEXER_ROOT
#define TLPS_FUZZ_LEXER_ROOT "../tests/fixtures/fuzz/lexer"
#endif
#ifndef TLPS_FUZZ_PARSER_ROOT
#define TLPS_FUZZ_PARSER_ROOT "../tests/fixtures/fuzz/parser"
#endif
#ifndef TLPS_FUZZ_MARSHAL_ROOT
#define TLPS_FUZZ_MARSHAL_ROOT "../tests/fixtures/fuzz/marshal"
#endif

static int check_seed(const Tlps_Fixture* fixture, Tlps_SpecCategory category)
{
    Tlps_FileContents input = {0};
    Tlps_Status status = tlps_read_file_limited(fixture->input_path, (size_t)TLPS_FUZZ_MAX_INPUT_BYTES, &input);

    if (status != TLPS_STATUS_OK && status != TLPS_STATUS_LIMIT_EXCEEDED)
    {
        return 0;
    }
    int result = tlps_fuzz_check(category, (const uint8_t*)input.data, input.length);
    tlps_release_file(&input);
    return result;
}

static const char* category_name(Tlps_SpecCategory category)
{
    switch (category)
    {
    case TLPS_FUZZ_LEXER:
        return "lexer";
    case TLPS_FUZZ_PARSER:
        return "parser";
    case TLPS_FUZZ_MARSHAL:
        return "marshal";
    default:
        return NULL;
    }
}

static const char* category_root(Tlps_SpecCategory category)
{
    switch (category)
    {
    case TLPS_FUZZ_LEXER:
        return TLPS_FUZZ_LEXER_ROOT;
    case TLPS_FUZZ_PARSER:
        return TLPS_FUZZ_PARSER_ROOT;
    case TLPS_FUZZ_MARSHAL:
        return TLPS_FUZZ_MARSHAL_ROOT;
    default:
        return NULL;
    }
}

static int parse_category(const char* text, Tlps_SpecCategory* out_category)
{
    if (text == NULL || out_category == NULL)
    {
        return 0;
    }
    if (strcmp(text, "lexer") == 0)
    {
        *out_category = TLPS_FUZZ_LEXER;
        return 1;
    }
    if (strcmp(text, "parser") == 0)
    {
        *out_category = TLPS_FUZZ_PARSER;
        return 1;
    }
    if (strcmp(text, "marshal") == 0)
    {
        *out_category = TLPS_FUZZ_MARSHAL;
        return 1;
    }
    return 0;
}

static int check_group(const Tlps_FixtureSet* set, Tlps_SpecCategory category)
{
    size_t index;
    int result = 1;

    if (set == NULL || set->count == 0u || tlps_fixture_set_report(set, stdout) != TLPS_STATUS_OK)
    {
        return 0;
    }
    for (index = 0u; index < set->count; ++index)
    {
        if (!check_seed(&set->items[index], category))
        {
            fprintf(stderr, "fuzz fixture failed: %s (%s)\n", set->items[index].identity, category_name(category));
            fprintf(
                stderr, "minimized input promotion: ./tlps_integration_seed_corpus_test --promote %s %s %s\n",
                category_name(category), set->items[index].input_path, set->items[index].identity
            );
            result = 0;
        }
    }
    return result;
}

static int promote_input(const char* source_path, const char* category_text, const char* identity)
{
    Tlps_SpecCategory category;
    const char* root;

    if (!parse_category(category_text, &category))
    {
        return 0;
    }
    root = category_root(category);
    if (root == NULL || tlps_promote_fuzz_input(source_path, root, identity, category) != TLPS_STATUS_OK)
    {
        return 0;
    }
    return 1;
}

int main(int argc, char** argv)
{
    Tlps_FixtureSet lexer = {0};
    Tlps_FixtureSet parser = {0};
    Tlps_FixtureSet marshal = {0};
    int result = 1;

    if (argc == 5 && strcmp(argv[1], "--promote") == 0)
    {
        return promote_input(argv[3], argv[2], argv[4]) ? 0 : 1;
    }
    if (argc != 1)
    {
        fprintf(stderr, "usage: %s [--promote lexer|parser|marshal SOURCE IDENTITY]\n", argv[0]);
        return 1;
    }
    if (tlps_discover_fixtures(TLPS_FUZZ_LEXER_ROOT, TLPS_FUZZ_LEXER, &lexer) != TLPS_STATUS_OK
        || tlps_discover_fixtures(TLPS_FUZZ_PARSER_ROOT, TLPS_FUZZ_PARSER, &parser) != TLPS_STATUS_OK
        || tlps_discover_fixtures(TLPS_FUZZ_MARSHAL_ROOT, TLPS_FUZZ_MARSHAL, &marshal) != TLPS_STATUS_OK
        || !check_group(&lexer, TLPS_FUZZ_LEXER) || !check_group(&parser, TLPS_FUZZ_PARSER)
        || !check_group(&marshal, TLPS_FUZZ_MARSHAL))
    {
        goto cleanup;
    }
    result = 0;

cleanup:
    tlps_fixture_set_release(&lexer);
    tlps_fixture_set_release(&parser);
    tlps_fixture_set_release(&marshal);
    return result;
}
