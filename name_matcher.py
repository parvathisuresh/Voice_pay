def levenshtein_distance(name1, name2):
    name1 = " ".join(name1.casefold().split())
    name2 = " ".join(name2.casefold().split())

    rows = len(name1) + 1
    cols = len(name2) + 1

    dp = [[0] * cols for _ in range(rows)]

    for i in range(rows):
        dp[i][0] = i

    for j in range(cols):
        dp[0][j] = j

    for i in range(1, rows):

        for j in range(1, cols):

            if name1[i - 1] == name2[j - 1]:
                cost = 0
            else:
                cost = 1

            dp[i][j] = min(
                dp[i - 1][j] + 1,
                dp[i][j - 1] + 1,
                dp[i - 1][j - 1] + cost
            )

    return dp[rows - 1][cols - 1]


def find_matching_names(input_name, beneficiaries):
    input_name = " ".join(input_name.casefold().split())
    if not input_name:
        return []
    results = []

    for person in beneficiaries:
        person_name = " ".join(person["name"].casefold().split())

        distance = levenshtein_distance(
            input_name,
            person_name
        )

        max_length = max(
            len(input_name),
            len(person_name),
            1
        )

        similarity = (
            1 - distance / max_length
        ) * 100

        if similarity >= 60:

            results.append({
                "id": person["id"],
                "name": person["name"],
                "upi_id": person["upi_id"],
                "recipient_user_id": person.get("recipient_user_id"),
                "distance": distance,
                "similarity": round(similarity, 2)
            })

    results.sort(
        key=lambda x: (
            x["distance"],
            -x["similarity"]
        )
    )

    return results