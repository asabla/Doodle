package research

import "errors"

var ErrQueueChanged = errors.New("question list changed")

type QuestionQuery struct {
	State    string `json:"state"`
	Filter   string `json:"filter"`
	Order    string `json:"order"`
	Offset   int64  `json:"offset"`
	Sequence int64  `json:"sequence"`
}

func (q QuestionQuery) Valid() bool {
	switch q.State {
	case "", "open", "deferred", "resolved", "reopened":
	default:
		return false
	}

	return (q.Order == "newest" || q.Order == "oldest") && len(q.Filter) <= 1024 && (q.Filter == "" || validText(q.Filter)) &&
		q.Offset >= 0 && q.Sequence >= 0 && (q.Offset == 0 || q.Sequence > 0)
}

type QuestionPage struct {
	Sequence int64
	Total    int64
	Items    []Record
}
