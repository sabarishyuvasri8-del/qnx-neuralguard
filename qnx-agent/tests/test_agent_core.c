#include "neuralguard_agent.h"
#include "periodic_workload.h"
#include "qnx_platform.h"

#include <assert.h>
#include <stdio.h>
#include <string.h>

static void test_ring_buffer_bounded_wrap(void) {
    ng_event_recorder_t rec;
    ng_recorder_init(&rec);
    assert(ng_recorder_occupancy(&rec) == 0);

    char msg[64];
    for (int i = 0; i < NG_RING_CAPACITY + 10; ++i) {
        snprintf(msg, sizeof(msg), "{\"idx\":%d}\n", i);
        assert(ng_recorder_push(&rec, msg) == true);
    }

    assert(ng_recorder_occupancy(&rec) == NG_RING_CAPACITY);
    assert(rec.total_dropped == 10);

    char out[NG_MAX_FRAME_BYTES];
    assert(ng_recorder_pop(&rec, out, sizeof(out)) == true);
    assert(strcmp(out, "{\"idx\":10}\n") == 0);
    assert(ng_recorder_occupancy(&rec) == NG_RING_CAPACITY - 1);
}

static void test_deadline_math_and_clock_error_guard(void) {
    ng_deadline_tracker_t tracker;
    ng_deadline_tracker_init(&tracker);

    ng_activation_input_t ok;
    memset(&ok, 0, sizeof(ok));
    ok.activation_id = 0;
    ok.release_ns = 1000000000ULL;
    ok.start_ns = 1000100000ULL;
    ok.completion_ns = 1002200000ULL;
    ok.period_ns = 10000000ULL;
    ok.nominal_release_ns = 1000000000ULL;
    ok.relative_deadline_ns = 4000000ULL;
    ok.execution_budget_ns = 3200000ULL;
    ok.cpu_time_ns = -1;
    ok.priority = -1;
    ok.pid = 123;
    ok.tid = 1;
    snprintf(ok.task_name, sizeof(ok.task_name), "sensor_pipeline");

    ng_deadline_eval_t ev_ok = ng_deadline_evaluate(&tracker, &ok);
    assert(ev_ok.valid == true);
    assert(ev_ok.scheduling_latency_ns == 100000ULL);
    assert(ev_ok.execution_duration_ns == 2100000ULL);
    assert(ev_ok.response_time_ns == 2200000ULL);
    assert(ev_ok.slack_ns == 1800000LL);
    assert(ev_ok.deadline_met == true);
    assert(ev_ok.execution_overrun == false);

    /* Controlled overrun: 5.8ms execution against 4.0ms deadline */
    ng_activation_input_t miss = ok;
    miss.activation_id = 1;
    miss.release_ns = 1010000000ULL;
    miss.start_ns = 1010120000ULL;
    miss.completion_ns = 1015920000ULL;
    miss.nominal_release_ns = 1010000000ULL;

    ng_deadline_eval_t ev_miss = ng_deadline_evaluate(&tracker, &miss);
    assert(ev_miss.valid == true);
    assert(ev_miss.deadline_met == false);
    assert(ev_miss.deadline_overrun_ns == 1920000ULL);
    assert(ev_miss.execution_overrun == true);
    assert(ev_miss.consecutive_misses == 1);

    /* Inverted clock timestamp must be rejected */
    ng_activation_input_t bad = ok;
    bad.activation_id = 2;
    bad.start_ns = bad.release_ns - 10;
    ng_deadline_eval_t ev_bad = ng_deadline_evaluate(&tracker, &bad);
    assert(ev_bad.valid == false);
    assert(tracker.invalid_clock_samples == 1);

    /* Verify NDJSON formatting sets source_kind = qnx_target when is_qnx_target = true */
    char ndjson[NG_MAX_FRAME_BYTES];
    int len = ng_format_activation_ndjson(ndjson, sizeof(ndjson), "qnx-test", 42, &miss, &ev_miss, true);
    assert(len > 0);
    assert(strstr(ndjson, "\"source_kind\":\"qnx_target\"") != NULL);
    assert(strstr(ndjson, "\"cpu_time_ns\":null") != NULL);
}

static void test_monotonic_clock_and_platform_health(void) {
    uint64_t t1 = ng_monotonic_now_ns();
    ng_test_workload_busy_spin_ns(200000ULL);
    uint64_t t2 = ng_monotonic_now_ns();
    assert(t2 > t1);

    ng_platform_health_t health;
    ng_platform_sample_health(&health);
    assert(health.cpu_percent.available == false);
}

int main(void) {
    test_ring_buffer_bounded_wrap();
    test_deadline_math_and_clock_error_guard();
    test_monotonic_clock_and_platform_health();
    printf("All C11 agent core unit tests PASSED.\n");
    return 0;
}
