#if !defined(_POSIX_C_SOURCE)
#define _POSIX_C_SOURCE 200809L
#endif

#include "neuralguard_agent.h"

#include <stdio.h>
#include <string.h>
#include <time.h>

uint64_t ng_monotonic_now_ns(void) {
    struct timespec ts;
    if (clock_gettime(CLOCK_MONOTONIC, &ts) != 0) {
        return 0;
    }
    return (uint64_t)ts.tv_sec * 1000000000ULL + (uint64_t)ts.tv_nsec;
}

int64_t ng_thread_cputime_now_ns(void) {
#if defined(CLOCK_THREAD_CPUTIME_ID)
    struct timespec ts;
    if (clock_gettime(CLOCK_THREAD_CPUTIME_ID, &ts) == 0) {
        return (int64_t)ts.tv_sec * 1000000000LL + (int64_t)ts.tv_nsec;
    }
#endif
    return -1;
}

void ng_deadline_tracker_init(ng_deadline_tracker_t *tracker) {
    if (!tracker) return;
    memset(tracker, 0, sizeof(*tracker));
}

ng_deadline_eval_t ng_deadline_evaluate(
    ng_deadline_tracker_t *tracker,
    const ng_activation_input_t *input
) {
    ng_deadline_eval_t out;
    memset(&out, 0, sizeof(out));

    if (!tracker || !input) return out;
    tracker->total_activations++;

    if (input->release_ns == 0 ||
        input->start_ns < input->release_ns ||
        input->completion_ns < input->start_ns ||
        input->relative_deadline_ns == 0) {
        tracker->invalid_clock_samples++;
        out.valid = false;
        return out;
    }

    out.valid = true;
    out.scheduling_latency_ns = input->start_ns - input->release_ns;
    out.execution_duration_ns = input->completion_ns - input->start_ns;
    out.response_time_ns = input->completion_ns - input->release_ns;

    uint64_t nom_ns = input->nominal_release_ns;
    if (nom_ns == 0 && input->period_ns > 0) {
        if (!tracker->origin_set) {
            tracker->nominal_origin_ns = input->release_ns;
            tracker->first_activation_id = input->activation_id;
            tracker->origin_set = true;
        }
        int64_t delta_k = (int64_t)input->activation_id - (int64_t)tracker->first_activation_id;
        int64_t cand = (int64_t)tracker->nominal_origin_ns + delta_k * (int64_t)input->period_ns;
        if (cand > 0) {
            nom_ns = (uint64_t)cand;
        }
    }

    if (nom_ns > 0) {
        out.release_jitter_ns = (int64_t)input->release_ns - (int64_t)nom_ns;
    }

    out.slack_ns = (int64_t)input->relative_deadline_ns - (int64_t)out.response_time_ns;
    out.deadline_met = out.slack_ns >= 0;
    out.deadline_overrun_ns = out.deadline_met ? 0ULL : (uint64_t)(-out.slack_ns);

    if (input->execution_budget_ns > 0 && out.execution_duration_ns > input->execution_budget_ns) {
        out.execution_overrun = true;
        out.execution_budget_overrun_ns = out.execution_duration_ns - input->execution_budget_ns;
        tracker->execution_overruns++;
    }

    if (!out.deadline_met) {
        tracker->missed_deadlines++;
        tracker->current_consecutive_misses++;
        if (tracker->current_consecutive_misses > tracker->max_consecutive_misses) {
            tracker->max_consecutive_misses = tracker->current_consecutive_misses;
        }
    } else {
        tracker->current_consecutive_misses = 0;
    }
    out.consecutive_misses = tracker->current_consecutive_misses;

    if (out.execution_duration_ns > tracker->max_execution_ns) {
        tracker->max_execution_ns = out.execution_duration_ns;
    }

    /* Streaming Welford mean/M2 */
    double n = (double)(tracker->total_activations - tracker->invalid_clock_samples);
    double val = (double)out.execution_duration_ns;
    double delta = val - tracker->avg_execution_ns;
    tracker->avg_execution_ns += delta / n;
    double delta2 = val - tracker->avg_execution_ns;
    tracker->m2_execution += delta * delta2;

    return out;
}

int ng_format_activation_ndjson(
    char *out_buf,
    size_t out_size,
    const char *source_id,
    uint64_t seq_num,
    const ng_activation_input_t *input,
    const ng_deadline_eval_t *eval,
    bool is_qnx_target
) {
    if (!out_buf || out_size == 0 || !source_id || !input || !eval) return -1;

    const char *source_kind = is_qnx_target ? "qnx_target" : "synthetic";
    const char *severity = !eval->valid || !eval->deadline_met ? "critical"
                         : eval->execution_overrun ? "warning"
                                                   : "info";

    char cpu_buf[32];
    if (input->cpu_time_ns >= 0) {
        snprintf(cpu_buf, sizeof(cpu_buf), "%lld", (long long)input->cpu_time_ns);
    } else {
        snprintf(cpu_buf, sizeof(cpu_buf), "null");
    }

    char prio_buf[16];
    if (input->priority >= 0) {
        snprintf(prio_buf, sizeof(prio_buf), "%d", (int)input->priority);
    } else {
        snprintf(prio_buf, sizeof(prio_buf), "null");
    }

    char policy_buf[32];
    if (input->sched_policy[0] != '\0') {
        snprintf(policy_buf, sizeof(policy_buf), "\"%s\"", input->sched_policy);
    } else {
        snprintf(policy_buf, sizeof(policy_buf), "null");
    }

    char budget_buf[32];
    if (input->execution_budget_ns > 0) {
        snprintf(budget_buf, sizeof(budget_buf), "%llu", (unsigned long long)input->execution_budget_ns);
    } else {
        snprintf(budget_buf, sizeof(budget_buf), "null");
    }

    char period_buf[32];
    if (input->period_ns > 0) {
        snprintf(period_buf, sizeof(period_buf), "%llu", (unsigned long long)input->period_ns);
    } else {
        snprintf(period_buf, sizeof(period_buf), "null");
    }

    char nom_buf[32];
    if (input->nominal_release_ns > 0) {
        snprintf(nom_buf, sizeof(nom_buf), "%llu", (unsigned long long)input->nominal_release_ns);
    } else {
        snprintf(nom_buf, sizeof(nom_buf), "null");
    }

    int written = snprintf(
        out_buf,
        out_size,
        "{\"schema_version\":\"%s\",\"event_id\":\"%s-%llu\",\"sequence_num\":%llu,"
        "\"timestamp_monotonic_ns\":%llu,\"source_id\":\"%s\",\"source_kind\":\"%s\","
        "\"process_id\":%d,\"thread_id\":%d,\"event_type\":\"task_activation\","
        "\"task_name\":\"%s\",\"measurement\":%llu,\"measurement_unit\":\"ns\","
        "\"severity\":\"%s\",\"metadata\":{\"activation_id\":%llu,\"release_ns\":%llu,"
        "\"start_ns\":%llu,\"completion_ns\":%llu,\"period_ns\":%s,"
        "\"nominal_release_ns\":%s,\"relative_deadline_ns\":%llu,"
        "\"execution_budget_ns\":%s,\"cpu_time_ns\":%s,\"priority\":%s,"
        "\"sched_policy\":%s}}\n",
        NG_SCHEMA_VERSION,
        source_id,
        (unsigned long long)seq_num,
        (unsigned long long)seq_num,
        (unsigned long long)input->completion_ns,
        source_id,
        source_kind,
        (int)input->pid,
        (int)input->tid,
        input->task_name,
        (unsigned long long)eval->response_time_ns,
        severity,
        (unsigned long long)input->activation_id,
        (unsigned long long)input->release_ns,
        (unsigned long long)input->start_ns,
        (unsigned long long)input->completion_ns,
        period_buf,
        nom_buf,
        (unsigned long long)input->relative_deadline_ns,
        budget_buf,
        cpu_buf,
        prio_buf,
        policy_buf
    );

    if (written < 0 || (size_t)written >= out_size) return -1;
    return written;
}
