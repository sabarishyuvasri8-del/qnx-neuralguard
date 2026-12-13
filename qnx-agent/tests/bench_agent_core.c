#include "neuralguard_agent.h"
#include "qnx_platform.h"

#include <stdint.h>
#include <stdio.h>
#include <stdlib.h>
#include <string.h>

static int cmp_u64(const void *a, const void *b) {
    uint64_t va = *(const uint64_t *)a;
    uint64_t vb = *(const uint64_t *)b;
    return (va > vb) - (va < vb);
}

int main(void) {
    enum { ITERATIONS = 50000 };
    uint64_t *latencies_ns = (uint64_t *)calloc((size_t)ITERATIONS, sizeof(uint64_t));
    if (!latencies_ns) {
        fprintf(stderr, "allocation failed\n");
        return 1;
    }

    ng_event_recorder_t rec;
    ng_recorder_init(&rec);

    ng_deadline_tracker_t tracker;
    ng_deadline_tracker_init(&tracker);

    ng_activation_input_t sample;
    memset(&sample, 0, sizeof(sample));
    sample.period_ns = 10000000ULL;
    sample.relative_deadline_ns = 4000000ULL;
    sample.execution_budget_ns = 3200000ULL;
    sample.cpu_time_ns = -1;
    sample.priority = -1;
    sample.pid = 4201;
    sample.tid = 2;
    snprintf(sample.task_name, sizeof(sample.task_name), "sensor_pipeline");

    char frame[NG_MAX_FRAME_BYTES];
    char popped[NG_MAX_FRAME_BYTES];

    /* Warmup */
    for (int i = 0; i < 1000; ++i) {
        sample.activation_id = (uint64_t)i;
        sample.release_ns = 1000000000ULL + (uint64_t)i * 10000000ULL;
        sample.start_ns = sample.release_ns + 50000ULL;
        sample.completion_ns = sample.start_ns + 2100000ULL;
        sample.nominal_release_ns = sample.release_ns;
        ng_deadline_eval_t ev = ng_deadline_evaluate(&tracker, &sample);
        (void)ng_format_activation_ndjson(frame, sizeof(frame), "bench-qnx", (uint64_t)i, &sample, &ev, true);
        (void)ng_recorder_push(&rec, frame);
        (void)ng_recorder_pop(&rec, popped, sizeof(popped));
    }

    uint64_t total_start = ng_monotonic_now_ns();
    for (int i = 0; i < ITERATIONS; ++i) {
        sample.activation_id = (uint64_t)(i + 1000);
        sample.release_ns = 1000000000ULL + (uint64_t)(i + 1000) * 10000000ULL;
        sample.start_ns = sample.release_ns + 50000ULL;
        sample.completion_ns = sample.start_ns + 2100000ULL;
        sample.nominal_release_ns = sample.release_ns;

        uint64_t t0 = ng_monotonic_now_ns();
        ng_deadline_eval_t ev = ng_deadline_evaluate(&tracker, &sample);
        int len = ng_format_activation_ndjson(frame, sizeof(frame), "bench-qnx", (uint64_t)i, &sample, &ev, true);
        if (len > 0) {
            (void)ng_recorder_push(&rec, frame);
            (void)ng_recorder_pop(&rec, popped, sizeof(popped));
        }
        uint64_t t1 = ng_monotonic_now_ns();
        latencies_ns[i] = (t1 >= t0) ? (t1 - t0) : 0ULL;
    }
    uint64_t total_elapsed = ng_monotonic_now_ns() - total_start;

    qsort(latencies_ns, (size_t)ITERATIONS, sizeof(uint64_t), cmp_u64);
    uint64_t p50 = latencies_ns[ITERATIONS / 2];
    uint64_t p95 = latencies_ns[(ITERATIONS * 95) / 100];
    uint64_t p99 = latencies_ns[(ITERATIONS * 99) / 100];
    uint64_t max_ns = latencies_ns[ITERATIONS - 1];

    printf("{\n");
    printf("  \"iterations\": %d,\n", ITERATIONS);
    printf("  \"total_elapsed_ns\": %llu,\n", (unsigned long long)total_elapsed);
    printf("  \"p50_ns\": %llu,\n", (unsigned long long)p50);
    printf("  \"p95_ns\": %llu,\n", (unsigned long long)p95);
    printf("  \"p99_ns\": %llu,\n", (unsigned long long)p99);
    printf("  \"max_ns\": %llu,\n", (unsigned long long)max_ns);
    printf("  \"recorder_bytes\": %zu,\n", sizeof(ng_event_recorder_t));
    printf("  \"tracker_bytes\": %zu,\n", sizeof(ng_deadline_tracker_t));
    printf("  \"ring_capacity\": %d\n", NG_RING_CAPACITY);
    printf("}\n");

    free(latencies_ns);
    return 0;
}
