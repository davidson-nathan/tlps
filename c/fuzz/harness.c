#include "harness.h"

#include <stdio.h>
#include <string.h>

Tlps_Status tlps_fuzz_limits_init(Tlps_Limits* out_limits)
{
    Tlps_Status status;

    if (out_limits == NULL)
    {
        return TLPS_STATUS_INVALID_ARGUMENT;
    }
    status = Tlps_Limits_Init(out_limits);
    if (status != TLPS_STATUS_OK)
    {
        return status;
    }
    out_limits->max_input_bytes = TLPS_FUZZ_MAX_INPUT_BYTES;
    out_limits->max_output_bytes = TLPS_FUZZ_MAX_OUTPUT_BYTES;
    out_limits->max_tokens = TLPS_FUZZ_MAX_TOKENS;
    out_limits->max_depth = TLPS_FUZZ_MAX_DEPTH;
    out_limits->max_type_depth = TLPS_FUZZ_MAX_TYPE_DEPTH;
    out_limits->max_type_nodes = TLPS_FUZZ_MAX_TYPE_NODES;
    out_limits->max_declarations = UINT64_C(64);
    out_limits->max_identifier_bytes = UINT64_C(1024);
    out_limits->max_struct_fields = UINT64_C(64);
    out_limits->max_map_entries = UINT64_C(64);
    out_limits->max_array_entries = UINT64_C(64);
    out_limits->max_string_bytes = UINT64_C(1024);
    out_limits->max_key_bytes = TLPS_FUZZ_MAX_INPUT_BYTES;
    out_limits->max_value_nodes = TLPS_FUZZ_MAX_VALUE_NODES;
    out_limits->max_enum_members = UINT64_C(64);
    out_limits->max_union_branches = UINT64_C(32);
    out_limits->max_total_struct_fields = UINT64_C(256);
    out_limits->max_total_enum_members = UINT64_C(256);
    out_limits->max_total_union_branches = UINT64_C(256);
    out_limits->max_total_array_entries = UINT64_C(256);
    out_limits->max_total_map_entries = UINT64_C(256);
    out_limits->max_const_reference_work = TLPS_FUZZ_MAX_REFERENCE_WORK;
    out_limits->max_reference_work = TLPS_FUZZ_MAX_REFERENCE_WORK;
    out_limits->max_validation_work = TLPS_FUZZ_MAX_VALIDATION_WORK;
    out_limits->max_union_work = TLPS_FUZZ_MAX_UNION_WORK;
    out_limits->max_diagnostics = UINT64_C(128);
    out_limits->max_diagnostic_records = UINT64_C(128);
    out_limits->max_related_spans = UINT64_C(256);
    out_limits->max_conversion_nodes = UINT64_C(256);
    out_limits->max_number_digits = TLPS_FUZZ_MAX_NUMBER_DIGITS;
    out_limits->max_number_exponent = TLPS_FUZZ_MAX_NUMBER_EXPONENT;
    return TLPS_STATUS_OK;
}

void tlps_fuzz_observation_begin(Tlps_FuzzObservation* observation, const Tlps_Limits* limits, size_t input_length)
{
    if (observation == NULL)
    {
        return;
    }
    memset(observation, 0, sizeof(*observation));
    observation->status = TLPS_STATUS_INTERNAL_ERROR;
    observation->parse_status = TLPS_STATUS_OK;
    observation->validation_status = TLPS_STATUS_OK;
    observation->output_status = TLPS_STATUS_OK;
    observation->conversion_status = TLPS_STATUS_OK;
    observation->integral_status = TLPS_STATUS_OK;
    observation->int64_status = TLPS_STATUS_OK;
    observation->uint64_status = TLPS_STATUS_OK;
    observation->float32_status = TLPS_STATUS_OK;
    observation->float64_status = TLPS_STATUS_OK;
    observation->classification = TLPS_FUZZ_FAILURE;
    observation->input_length = input_length;
    if (limits == NULL)
    {
        return;
    }
    observation->budget_enforced = TLPS_TRUE;
    observation->budget.max_input_bytes = limits->max_input_bytes;
    observation->budget.max_output_bytes = limits->max_output_bytes;
    observation->budget.max_tokens = limits->max_tokens;
    observation->budget.max_depth = limits->max_depth;
    observation->budget.max_type_depth = limits->max_type_depth;
    observation->budget.max_type_nodes = limits->max_type_nodes;
    observation->budget.max_value_nodes = limits->max_value_nodes;
    observation->budget.max_reference_work = limits->max_reference_work;
    observation->budget.max_validation_work = limits->max_validation_work;
    observation->budget.max_union_work = limits->max_union_work;
    observation->budget.max_number_digits = limits->max_number_digits;
    observation->budget.max_number_exponent = limits->max_number_exponent;
}

Tlps_Status tlps_fuzz_input_limit_observation(size_t input_length, Tlps_FuzzObservation* observation)
{
    Tlps_Limits limits = {0};
    Tlps_Status status;

    if (observation == NULL)
    {
        return TLPS_STATUS_INVALID_ARGUMENT;
    }
    status = tlps_fuzz_limits_init(&limits);
    if (status != TLPS_STATUS_OK)
    {
        memset(observation, 0, sizeof(*observation));
        observation->status = status;
        observation->classification = TLPS_FUZZ_FAILURE;
        return status;
    }
    tlps_fuzz_observation_begin(observation, &limits, input_length);
    observation->status = TLPS_STATUS_LIMIT_EXCEEDED;
    observation->parse_status = observation->status;
    observation->validation_status = observation->status;
    observation->classification = TLPS_FUZZ_BUDGET_EXCEEDED;
    observation->budget_exceeded = TLPS_TRUE;
    return observation->status;
}

uint64_t tlps_fuzz_hash_bytes(const uint8_t* data, size_t length)
{
    uint64_t hash = UINT64_C(1469598103934665603);

    if (data == NULL && length != 0u)
    {
        return 0u;
    }
    for (size_t index = 0u; index < length; ++index)
    {
        hash ^= (uint64_t)data[index];
        hash *= UINT64_C(1099511628211);
    }
    return hash;
}

Tlps_Status tlps_fuzz_capture_diagnostics(const Tlps_DiagnosticList* diagnostics, Tlps_FuzzObservation* observation)
{
    Tlps_Status status;

    if (observation == NULL)
    {
        return TLPS_STATUS_INVALID_ARGUMENT;
    }
    observation->diagnostic_count = 0u;
    observation->diagnostic_code = 0;
    observation->diagnostic_phase = 0;
    if (diagnostics == NULL)
    {
        return TLPS_STATUS_OK;
    }
    status = Tlps_DiagnosticList_Count(diagnostics, &observation->diagnostic_count);
    if (status != TLPS_STATUS_OK || observation->diagnostic_count == 0u)
    {
        return status;
    }
    {
        const Tlps_Diagnostic* diagnostic = NULL;
        Tlps_DiagnosticInfo info = {0};

        status = Tlps_DiagnosticList_At(diagnostics, 0u, &diagnostic);
        if (status != TLPS_STATUS_OK)
        {
            return status;
        }
        info.struct_size = (uint32_t)sizeof(info);
        status = Tlps_Diagnostic_GetInfo(diagnostic, &info);
        if (status != TLPS_STATUS_OK)
        {
            return status;
        }
        observation->diagnostic_code = info.code;
        observation->diagnostic_phase = info.phase;
    }
    return TLPS_STATUS_OK;
}

Tlps_Bool tlps_fuzz_status_is_expected(Tlps_Status status)
{
    switch (status)
    {
    case TLPS_STATUS_INVALID_INPUT:
    case TLPS_STATUS_PARSE_ERROR:
    case TLPS_STATUS_TYPE_MISMATCH:
    case TLPS_STATUS_OVERFLOW:
        return TLPS_TRUE;
    default:
        return TLPS_FALSE;
    }
}

Tlps_Bool tlps_fuzz_status_is_budget(Tlps_Status status)
{
    return status == TLPS_STATUS_LIMIT_EXCEEDED ? TLPS_TRUE : TLPS_FALSE;
}

Tlps_FuzzClassification tlps_fuzz_classify(Tlps_Status status, size_t diagnostic_count)
{
    if (tlps_fuzz_status_is_budget(status) == TLPS_TRUE)
    {
        return TLPS_FUZZ_BUDGET_EXCEEDED;
    }
    if (status == TLPS_STATUS_OK)
    {
        return diagnostic_count == 0u ? TLPS_FUZZ_SUCCESS : TLPS_FUZZ_EXPECTED_ERROR;
    }
    return tlps_fuzz_status_is_expected(status) == TLPS_TRUE ? TLPS_FUZZ_EXPECTED_ERROR : TLPS_FUZZ_FAILURE;
}

const char* tlps_fuzz_classification_name(Tlps_FuzzClassification classification)
{
    switch (classification)
    {
    case TLPS_FUZZ_SUCCESS:
        return "success";
    case TLPS_FUZZ_EXPECTED_ERROR:
        return "expected-error";
    case TLPS_FUZZ_BUDGET_EXCEEDED:
        return "budget-exceeded";
    case TLPS_FUZZ_FAILURE:
        return "failure";
    default:
        return "unknown";
    }
}

static int budgets_equal(const Tlps_FuzzBudget* left, const Tlps_FuzzBudget* right)
{
    return left->max_input_bytes == right->max_input_bytes && left->max_output_bytes == right->max_output_bytes
           && left->max_tokens == right->max_tokens && left->max_depth == right->max_depth
           && left->max_type_depth == right->max_type_depth && left->max_type_nodes == right->max_type_nodes
           && left->max_value_nodes == right->max_value_nodes && left->max_reference_work == right->max_reference_work
           && left->max_validation_work == right->max_validation_work && left->max_union_work == right->max_union_work
           && left->max_number_digits == right->max_number_digits
           && left->max_number_exponent == right->max_number_exponent;
}

static int observations_equal(const Tlps_FuzzObservation* left, const Tlps_FuzzObservation* right)
{
    return left->status == right->status && left->parse_status == right->parse_status
           && left->validation_status == right->validation_status && left->output_status == right->output_status
           && left->conversion_status == right->conversion_status && left->integral_status == right->integral_status
           && left->int64_status == right->int64_status && left->uint64_status == right->uint64_status
           && left->float32_status == right->float32_status && left->float64_status == right->float64_status
           && left->diagnostic_code == right->diagnostic_code && left->diagnostic_phase == right->diagnostic_phase
           && left->classification == right->classification && left->budget_enforced == right->budget_enforced
           && left->document_published == right->document_published && left->expected_error == right->expected_error
           && left->budget_exceeded == right->budget_exceeded && left->input_length == right->input_length
           && left->token_count == right->token_count && left->diagnostic_count == right->diagnostic_count
           && left->output_length == right->output_length && left->output_hash == right->output_hash
           && budgets_equal(&left->budget, &right->budget);
}

static int observation_is_acceptable(const Tlps_FuzzObservation* observation, Tlps_SpecCategory category)
{
    if (observation->budget_enforced == TLPS_FALSE || observation->budget.max_input_bytes == 0u
        || observation->budget.max_output_bytes == 0u || observation->budget.max_tokens == 0u
        || observation->budget.max_depth == 0u || observation->budget.max_type_depth == 0u
        || observation->budget.max_type_nodes == 0u || observation->budget.max_value_nodes == 0u
        || observation->budget.max_reference_work == 0u || observation->budget.max_validation_work == 0u
        || observation->budget.max_union_work == 0u || observation->budget.max_number_digits == 0u
        || observation->budget.max_number_exponent <= 0 || observation->classification == TLPS_FUZZ_FAILURE)
    {
        return 0;
    }
    if ((uint64_t)observation->input_length > observation->budget.max_input_bytes
        && observation->status != TLPS_STATUS_LIMIT_EXCEEDED)
    {
        return 0;
    }
    if ((uint64_t)observation->token_count > observation->budget.max_tokens
        || (uint64_t)observation->output_length > observation->budget.max_output_bytes)
    {
        return 0;
    }
    if (category == TLPS_FUZZ_PARSER && observation->parse_status != TLPS_STATUS_OK
        && observation->classification == TLPS_FUZZ_EXPECTED_ERROR && observation->diagnostic_count == 0u)
    {
        return 0;
    }
    if (category == TLPS_FUZZ_LEXER && observation->status != TLPS_STATUS_OK
        && observation->status != TLPS_STATUS_LIMIT_EXCEEDED && observation->diagnostic_count == 0u)
    {
        return 0;
    }
    if (category == TLPS_FUZZ_PARSER
        && ((observation->parse_status != TLPS_STATUS_OK && observation->document_published == TLPS_TRUE)
            || (observation->parse_status == TLPS_STATUS_OK && observation->document_published == TLPS_FALSE)))
    {
        return 0;
    }
    if (observation->classification == TLPS_FUZZ_EXPECTED_ERROR && observation->expected_error == TLPS_FALSE)
    {
        return 0;
    }
    if (observation->classification == TLPS_FUZZ_BUDGET_EXCEEDED
        && (observation->budget_exceeded == TLPS_FALSE || observation->status != TLPS_STATUS_LIMIT_EXCEEDED))
    {
        return 0;
    }
    if (observation->classification == TLPS_FUZZ_SUCCESS
        && (observation->status != TLPS_STATUS_OK || observation->expected_error == TLPS_TRUE
            || observation->budget_exceeded == TLPS_TRUE))
    {
        return 0;
    }
    return 1;
}

int tlps_fuzz_check(Tlps_SpecCategory category, const uint8_t* data, size_t length)
{
    Tlps_FuzzObservation observations[TLPS_FUZZ_RUN_COUNT] = {{0}};
    Tlps_Status statuses[TLPS_FUZZ_RUN_COUNT] = {0};
    Tlps_ByteView byte_input = {data, length};

    for (size_t index = 0u; index < TLPS_FUZZ_RUN_COUNT; ++index)
    {
        if ((uint64_t)length > TLPS_FUZZ_MAX_INPUT_BYTES)
        {
            statuses[index] = tlps_fuzz_input_limit_observation(length, &observations[index]);
        }
        else if (category == TLPS_FUZZ_LEXER)
        {
            statuses[index] = tlps_fuzz_lexer_run(byte_input, &observations[index]);
        }
        else if (category == TLPS_FUZZ_PARSER)
        {
            statuses[index] = tlps_fuzz_parser_run(byte_input, &observations[index]);
        }
        else if (category == TLPS_FUZZ_MARSHAL)
        {
            statuses[index] = tlps_fuzz_marshal_run((Tlps_TextView){(const char*)data, length}, &observations[index]);
        }
        else
        {
            return 0;
        }
        if (statuses[index] != observations[index].status || !observation_is_acceptable(&observations[index], category))
        {
            fprintf(
                stderr, "fuzz classification: %s\n", tlps_fuzz_classification_name(observations[index].classification)
            );
            return 0;
        }
    }
    if (!observations_equal(&observations[0], &observations[1]))
    {
        fprintf(
            stderr, "fuzz classification changed: %s, %s\n",
            tlps_fuzz_classification_name(observations[0].classification),
            tlps_fuzz_classification_name(observations[1].classification)
        );
        return 0;
    }
    return 1;
}
