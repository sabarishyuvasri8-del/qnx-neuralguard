#include "neuralguard_agent.h"

#include <string.h>

void ng_recorder_init(ng_event_recorder_t *rec) {
    if (!rec) return;
    memset(rec, 0, sizeof(*rec));
}

bool ng_recorder_push(ng_event_recorder_t *rec, const char *ndjson_line) {
    if (!rec || !ndjson_line) return false;

    size_t len = strlen(ndjson_line);
    if (len == 0 || len >= NG_MAX_FRAME_BYTES) {
        rec->total_dropped++;
        return false;
    }

    if (rec->count == NG_RING_CAPACITY) {
        /* Bounded backpressure policy: overwrite oldest slot and count drop. */
        rec->head = (rec->head + 1) % NG_RING_CAPACITY;
        rec->count--;
        rec->total_dropped++;
    }

    memcpy(rec->frames[rec->tail], ndjson_line, len + 1);
    rec->tail = (rec->tail + 1) % NG_RING_CAPACITY;
    rec->count++;
    rec->total_pushed++;
    return true;
}

bool ng_recorder_pop(ng_event_recorder_t *rec, char *out_buf, size_t out_size) {
    if (!rec || !out_buf || out_size == 0 || rec->count == 0) return false;

    size_t len = strlen(rec->frames[rec->head]);
    if (len + 1 > out_size) return false;

    memcpy(out_buf, rec->frames[rec->head], len + 1);
    rec->head = (rec->head + 1) % NG_RING_CAPACITY;
    rec->count--;
    return true;
}

size_t ng_recorder_occupancy(const ng_event_recorder_t *rec) {
    return rec ? rec->count : 0;
}
